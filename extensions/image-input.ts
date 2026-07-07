import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, platform, tmpdir } from "node:os";
import path from "node:path";

const CONFIG_PATH = path.join(homedir(), ".pi", "agent", "image-input.config.json");
const DEFAULT_BASE_URL = "http://127.0.0.1:8089"; // ngrok or local OCR server
const ENDPOINT_SUFFIX = "/ocr";                    // static — always /ocr
const DEFAULT_LANGUAGE = "ru";
const DEFAULT_SHORTCUT = Key.ctrlShift("O");
const CLIPBOARD_SHORTCUT = Key.ctrlShift("V");
const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "bmp", "gif"];

// HTTP settings per spec
const MAX_RETRIES = 2;
const RETRY_BACKOFF_MIN_MS = 5000;
const RETRY_BACKOFF_MAX_MS = 10000;
const READ_TIMEOUT_MS = 300_000; // 5 minutes — ngrok free tier limit

type JsonObject = Record<string, unknown>;

/**
 * image-input.config.json schema.
 * Minimal config: baseUrl (ngrok URL or local), apiKey, language hint.
 */
type ImageInputConfigFile = {
  baseUrl: string;
  apiKey: string;
  language: string;
};

/** Resolved runtime config. */
type ImageInputConfig = {
  configPath: string;
  baseUrl: string;
  fullEndpointUrl: string;
  apiKey: string;
  language: string;
  shortcut: string;
};

// ---------------------------------------------------------------------------
// Config helpers
// ---------------------------------------------------------------------------

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringField(source: JsonObject, name: string, fallback: string): string {
  const value = source[name];
  return typeof value === "string" ? value : fallback;
}

function normalizeConfigFile(input: unknown): ImageInputConfigFile {
  const defaults = defaultConfigFile();
  const root = isObject(input) ? input : {};
  return {
    baseUrl: stringField(root, "baseUrl", defaults.baseUrl).trim(),
    apiKey: stringField(root, "apiKey", defaults.apiKey).trim(),
    language: stringField(root, "language", defaults.language).trim() || DEFAULT_LANGUAGE,
  };
}

function defaultConfigFile(): ImageInputConfigFile {
  return {
    baseUrl: DEFAULT_BASE_URL,
    apiKey: "",
    language: DEFAULT_LANGUAGE,
  };
}

function ensureDir(dir: string) {
  mkdirSync(dir, { recursive: true });
}

function writeConfigFile(config: unknown) {
  ensureDir(path.dirname(CONFIG_PATH));
  writeFileSync(CONFIG_PATH, `${JSON.stringify(normalizeConfigFile(config), null, 2)}\n`, { mode: 0o600 });
}

function loadConfigFile(): ImageInputConfigFile {
  if (!existsSync(CONFIG_PATH)) return defaultConfigFile();
  try {
    return normalizeConfigFile(JSON.parse(readFileSync(CONFIG_PATH, "utf8")));
  } catch (error) {
    throw new Error(`Failed to read image input config ${CONFIG_PATH}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function getConfig(): ImageInputConfig {
  const fileConfig = loadConfigFile();
  return {
    configPath: CONFIG_PATH,
    baseUrl: fileConfig.baseUrl.trim() || DEFAULT_BASE_URL,
    fullEndpointUrl: `${fileConfig.baseUrl.replace(/\/+$/, "")}${ENDPOINT_SUFFIX}`,
    apiKey: fileConfig.apiKey.trim(),
    language: fileConfig.language.trim() || DEFAULT_LANGUAGE,
    shortcut: DEFAULT_SHORTCUT,
  };
}

function writeConfigBaseUrl(url: string) {
  if (/\r|\n/.test(url)) throw new Error("baseUrl must be a single-line value");
  const config = loadConfigFile();
  config.baseUrl = url.trim();
  writeConfigFile(config);
}

function writeConfigApiKey(apiKey: string) {
  if (/\r|\n/.test(apiKey)) throw new Error("apiKey must be a single-line value");
  const config = loadConfigFile();
  config.apiKey = apiKey.trim();
  writeConfigFile(config);
}

function writeConfigLanguage(lang: string) {
  if (/\r|\n/.test(lang)) throw new Error("language must be a single-line value");
  const config = loadConfigFile();
  config.language = lang.trim() || DEFAULT_LANGUAGE;
  writeConfigFile(config);
}

// ---------------------------------------------------------------------------
// getTextFromImage — actual OCR API call (multipart/form-data)
// ---------------------------------------------------------------------------

/**
 * Extract text from an image file by sending it to the OCR endpoint.
 *
 * Request: POST {baseUrl}/ocr
 *   Content-Type: multipart/form-data
 *   Body:
 *     - file: the image binary (field name "file", filename "photo.jpg")
 *     - language: language hint from config (default "ru")
 * Headers:
 *   - ngrok-skip-browser-warning: true  (required for ngrok free tier)
 * Response: { text: string }
 *
 * Retry policy:
 *   - Retry on HTTP 503 and network errors only
 *   - Max 2 retries with exponential backoff (5s → 10s)
 *   - Do NOT retry on 400
 * Timeout: 300 seconds (ngrok free tier limit)
 *
 * @param imagePath  - absolute path to the image file
 * @param config     - runtime configuration
 * @returns          - { text: string } extracted text from the image
 */
export async function getTextFromImage(
  imagePath: string,
  config: ImageInputConfig,
): Promise<{ text: string }> {
  const imageUrl = config.fullEndpointUrl;
  const imageBuffer = readFileSync(imagePath);

  // Build multipart form data
  const boundary = `----PiMediaEngineFormBoundary${Date.now()}`;
  const parts: Buffer[] = [];

  // File field
  parts.push(Buffer.from(`--${boundary}\r\n`));
  parts.push(Buffer.from('Content-Disposition: form-data; name="file"; filename="photo.jpg"\r\n'));
  parts.push(Buffer.from("Content-Type: image/jpeg\r\n\r\n"));
  parts.push(imageBuffer);
  parts.push(Buffer.from("\r\n"));

  // Language field
  parts.push(Buffer.from(`--${boundary}\r\n`));
  parts.push(Buffer.from('Content-Disposition: form-data; name="language"\r\n\r\n'));
  parts.push(Buffer.from(`${config.language}\r\n`));

  // Closing boundary
  parts.push(Buffer.from(`--${boundary}--\r\n`));

  const body = Buffer.concat(parts);
  const headers: Record<string, string> = {
    "Content-Type": `multipart/form-data; boundary=${boundary}`,
    "ngrok-skip-browser-warning": "true",
  };

  // Add API key if present
  if (config.apiKey) {
    headers["Authorization"] = `Bearer ${config.apiKey}`;
  }

  /**
   * Single attempt to call the OCR endpoint with retry backoff.
   */
  async function callWithRetry(attempt: number): Promise<{ text: string }> {
    let responseText: string;

    try {
      const response = await fetch(imageUrl, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });

      // Don't retry on 400 — client error, won't help to retry
      if (response.status === 400) {
        const errorBody = await response.text();
        throw new Error(`OCR endpoint returned 400: ${errorBody}`);
      }

      // Retry on 503 (service temporarily unavailable) or connection errors
      if (!response.ok && (response.status === 503 || response.status === 0)) {
        if (attempt < MAX_RETRIES) {
          const backoffMs = Math.min(
            RETRY_BACKOFF_MIN_MS * Math.pow(2, attempt - 1),
            RETRY_BACKOFF_MAX_MS,
          );
          await sleep(backoffMs);
          return callWithRetry(attempt + 1);
        }
        throw new Error(`OCR request failed after ${attempt} attempts. Status: ${response.status}`);
      }

      if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`OCR endpoint error ${response.status}: ${errorBody}`);
      }

      const data = await response.json() as { text?: string };
      responseText = data.text ?? "";
    } catch (error) {
      // Network errors (fetch throws TypeError on connection failures)
      if (error instanceof TypeError && error.message.includes("fetch")) {
        if (attempt < MAX_RETRIES) {
          const backoffMs = Math.min(
            RETRY_BACKOFF_MIN_MS * Math.pow(2, attempt - 1),
            RETRY_BACKOFF_MAX_MS,
          );
          await sleep(backoffMs);
          return callWithRetry(attempt + 1);
        }
        throw new Error(`OCR network error after ${attempt} attempts. Make sure the OCR server is running.`);
      }

      // Timeout errors — retry
      if (error instanceof Error && error.name === "TimeoutError") {
        if (attempt < MAX_RETRIES) {
          const backoffMs = Math.min(
            RETRY_BACKOFF_MIN_MS * Math.pow(2, attempt - 1),
            RETRY_BACKOFF_MAX_MS,
          );
          await sleep(backoffMs);
          return callWithRetry(attempt + 1);
        }
        throw new Error(`OCR timeout after ${READ_TIMEOUT_MS / 1000}s (max retries reached)`);
      }

      // Other errors — don't retry
      throw error;
    }

    return { text: responseText };
  }

  return callWithRetry(1);
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

const OCR_TRANSCRIPT_NOTICE = "(OCR transcript — may contain errors; please verify)";

function editorHasOcrTranscriptNotice(editorText: string): boolean {
  return editorText.replace(/\r\n/g, "\n").includes(OCR_TRANSCRIPT_NOTICE);
}

function wrapOcrTranscript(rawText: string, currentEditorText = ""): string {
  const trimmed = rawText.trim();
  if (!trimmed) return "";
  if (editorHasOcrTranscriptNotice(currentEditorText)) return trimmed;
  return `${OCR_TRANSCRIPT_NOTICE}\n\n${trimmed}`;
}

function insertIntoEditor(ctx: ExtensionContext, text: string) {
  const trimmed = text.trim();
  if (!trimmed) return;
  ctx.ui.pasteToEditor(trimmed);
}

function requireInteractiveUi(ctx: ExtensionContext, action: string): boolean {
  if (ctx.hasUI) return true;
  ctx.ui.notify(`Image ${action} requires interactive pi UI. Use /image config or /image help for setup information.`, "error");
  return false;
}

// ---------------------------------------------------------------------------
// File picker dialog
// ---------------------------------------------------------------------------

function normalizePickedPath(rawPath: string): string | null {
  const trimmed = rawPath.trim().replace(/^["']|["']$/g, "");
  return trimmed || null;
}

function openWindowsImageFilePicker(): string | null {
  const filter = "Images (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif)|*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif|All files (*.*)|*.*";
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$dialog = New-Object System.Windows.Forms.OpenFileDialog",
    "$dialog.Title = 'Select an image'",
    `$dialog.Filter = '${filter}'`,
    "$dialog.Multiselect = $false",
    "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {",
    "  [Console]::Out.Write($dialog.FileName)",
    "}",
  ].join("; ");

  const result = spawnSync("powershell", ["-STA", "-NoProfile", "-Command", script], {
    encoding: "utf8",
    timeout: 120_000,
  });

  if (result.error) return null;
  return normalizePickedPath(result.stdout ?? "");
}

function openMacImageFilePicker(): string | null {
  const script = 'POSIX path of (choose file with prompt "Select an image")';
  const result = spawnSync("osascript", ["-e", script], {
    encoding: "utf8",
    timeout: 120_000,
  });

  if (result.status !== 0) return null;
  return normalizePickedPath(result.stdout ?? "");
}

function openLinuxImageFilePicker(): string | null {
  const filter = `Images | ${IMAGE_EXTENSIONS.map((ext) => `*.${ext}`).join(" ")}`;
  const commands: Array<{ command: string; args: string[] }> = [
    { command: "zenity", args: ["--file-selection", "--title=Select an image", `--file-filter=${filter}`] },
    { command: "kdialog", args: ["--getopenfilename", homedir(), "Images (*.png *.jpg *.jpeg *.webp *.bmp *.gif)"] },
  ];

  for (const { command, args } of commands) {
    const result = spawnSync(command, args, { encoding: "utf8", timeout: 120_000 });
    if (result.status === 0) {
      const picked = normalizePickedPath(result.stdout ?? "");
      if (picked) return picked;
    }
  }

  return null;
}

function openNativeImageFilePicker(): string | null {
  const os = platform();
  if (os === "win32") return openWindowsImageFilePicker();
  if (os === "darwin") return openMacImageFilePicker();
  if (os === "linux") return openLinuxImageFilePicker();
  return null;
}

async function pickImageFile(ctx: ExtensionContext, providedPath = ""): Promise<string | null> {
  const directPath = normalizePickedPath(providedPath);
  if (directPath) return directPath;

  const nativePath = openNativeImageFilePicker();
  if (nativePath) return nativePath;

  const manualPath = await ctx.ui.input(
    "Image path",
    "Enter full path to an image file (native file picker unavailable)",
  );
  return normalizePickedPath(manualPath ?? "");
}

// ---------------------------------------------------------------------------
// Clipboard image capture
// ---------------------------------------------------------------------------

type TempClipboardImage = {
  filePath: string;
  cleanup: () => void;
};

function createTempClipboardImagePath(ext = "png"): string {
  return path.join(tmpdir(), `pi-media-engine-clip-${randomUUID()}.${ext}`);
}

function readWindowsClipboardImage(tmpFile: string): boolean {
  const quotedPath = tmpFile.replaceAll("'", "''");
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "Add-Type -AssemblyName System.Drawing",
    `$path = '${quotedPath}'`,
    "$img = [System.Windows.Forms.Clipboard]::GetImage()",
    "if ($img) { $img.Save($path, [System.Drawing.Imaging.ImageFormat]::Png); Write-Output 'ok' } else { Write-Output 'empty' }",
  ].join("; ");

  const result = spawnSync("powershell", ["-STA", "-NoProfile", "-Command", script], {
    encoding: "utf8",
    timeout: 10_000,
  });

  if (result.status !== 0) return false;
  if ((result.stdout ?? "").trim() !== "ok") return false;
  return existsSync(tmpFile) && statSync(tmpFile).size > 0;
}

function readMacClipboardImage(tmpFile: string): boolean {
  const pngpaste = spawnSync("pngpaste", [tmpFile], { encoding: "utf8", timeout: 10_000 });
  if (pngpaste.status === 0 && existsSync(tmpFile) && statSync(tmpFile).size > 0) {
    return true;
  }

  const quotedPath = tmpFile.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = [
    'ObjC.import("AppKit");',
    "var pasteboard = $.NSPasteboard.generalPasteboard;",
    "var classes = $.NSArray.arrayWithObject($.NSImage);",
    "var images = pasteboard.readObjectsForClassesOptions(classes, null);",
    "if (images.count === 0) { $.exit(1); }",
    "var image = images.objectAtIndex(0);",
    "var tiff = image.TIFFRepresentation;",
    "var bitmap = $.NSBitmapImageRep.imageRepWithData(tiff);",
    "var png = bitmap.representationUsingTypeProperties($($.NSBitmapImageFileTypePNG), $({}));",
    `png.writeToFileAtomically($("${quotedPath}"), true);`,
  ].join(" ");

  const result = spawnSync("osascript", ["-l", "JavaScript", "-e", script], {
    encoding: "utf8",
    timeout: 10_000,
  });

  return result.status === 0 && existsSync(tmpFile) && statSync(tmpFile).size > 0;
}

function readLinuxClipboardImage(tmpFile: string): boolean {
  const mimeTypes = ["image/png", "image/jpeg", "image/webp"];
  for (const mimeType of mimeTypes) {
    const wlPaste = spawnSync("wl-paste", ["-t", mimeType], { encoding: "buffer", timeout: 5_000, maxBuffer: 50 * 1024 * 1024 });
    if (wlPaste.status === 0 && wlPaste.stdout.length > 0) {
      writeFileSync(tmpFile, wlPaste.stdout);
      return true;
    }

    const xclip = spawnSync("xclip", ["-selection", "clipboard", "-t", mimeType, "-o"], {
      encoding: "buffer",
      timeout: 5_000,
      maxBuffer: 50 * 1024 * 1024,
    });
    if (xclip.status === 0 && xclip.stdout.length > 0) {
      writeFileSync(tmpFile, xclip.stdout);
      return true;
    }
  }

  return false;
}

function readClipboardImageToTempFile(): TempClipboardImage | null {
  const tmpFile = createTempClipboardImagePath();
  const os = platform();
  let ok = false;

  if (os === "win32") {
    ok = readWindowsClipboardImage(tmpFile);
  } else if (os === "darwin") {
    ok = readMacClipboardImage(tmpFile);
  } else if (os === "linux") {
    ok = readLinuxClipboardImage(tmpFile);
    if (!ok) {
      ok = readWindowsClipboardImage(tmpFile);
    }
  }

  if (!ok) {
    try {
      unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup errors.
    }
    return null;
  }

  return {
    filePath: tmpFile,
    cleanup: () => {
      try {
        unlinkSync(tmpFile);
      } catch {
        // Ignore cleanup errors.
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Main handler — pick image and transcribe
// ---------------------------------------------------------------------------

async function processImageFile(ctx: ExtensionContext, filePath: string) {
  const config = getConfig();

  try {
    statSync(filePath);
  } catch {
    ctx.ui.notify(`Cannot read file: ${filePath}`, "error");
    return;
  }

  ctx.ui.setStatus("image-input", ctx.ui.theme.fg("warning", "● processing image"));

  try {
    const result = await getTextFromImage(filePath, config);

    if (!result.text.trim()) {
      ctx.ui.setStatus("image-input", undefined);
      ctx.ui.notify(`No text detected in: ${path.basename(filePath)}`, "info");
      return;
    }

    const finalText = wrapOcrTranscript(result.text, ctx.ui.getEditorText());
    insertIntoEditor(ctx, finalText);
    ctx.ui.setStatus("image-input", undefined);
    ctx.ui.notify(`OCR text inserted from: ${path.basename(filePath)}`, "info");
  } catch (error) {
    ctx.ui.setStatus("image-input", undefined);
    ctx.ui.notify(`Image processing error: ${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

async function processImage(ctx: ExtensionContext, providedPath = "") {
  if (!requireInteractiveUi(ctx, "processing")) return;

  const filePath = await pickImageFile(ctx, providedPath);
  if (!filePath) {
    ctx.ui.notify("No image selected.", "warning");
    return;
  }

  await processImageFile(ctx, filePath);
}

async function processClipboardImage(ctx: ExtensionContext) {
  if (!requireInteractiveUi(ctx, "clipboard paste")) return;

  const clipboardImage = readClipboardImageToTempFile();
  if (!clipboardImage) {
    ctx.ui.notify(
      "No image in clipboard. Copy a screenshot or image first (Win+Shift+S, Snipping Tool, browser image, etc.).",
      "warning",
    );
    return;
  }

  try {
    await processImageFile(ctx, clipboardImage.filePath);
  } finally {
    clipboardImage.cleanup();
  }
}

// ---------------------------------------------------------------------------
// Commands & help
// ---------------------------------------------------------------------------

function configSummary(config: ImageInputConfig): string {
  return [
    "Image input config:",
    `- config file: ${config.configPath}${existsSync(config.configPath) ? "" : " (missing; run /image init to create it)"}`,
    `- baseUrl: ${config.baseUrl}`,
    `- fullEndpointUrl: ${config.fullEndpointUrl}`,
    `- apiKey: ${config.apiKey ? "set" : "missing"}`,
    `- language: ${config.language}`,
    "",
    "- Commands:",
    "  /image pick [path]  — open file picker (or use path) and process image",
    "  /image paste        — OCR image from clipboard",
    "  /image config       — show current configuration",
    "  /image key      — set or replace the API key",
    "  /image url      — update base URL (ngrok or local)",
    "  /image language — set language hint (default: ru)",
    "  /image init     — create/update config file",
    "  /image help     — show this help",
  ].join("\n");
}

function setupHelp(config = getConfig()): string {
  return [
    "pi Media Engine (OCR) setup:",
    `- Current endpoint: ${config.fullEndpointUrl}`,
    `- Language hint: ${config.language}`,
    `- Config file: ${config.configPath}`,
    "",
    "- Requirements:",
    "  - Ollama running (D:\\Ollama\\app\\ollama.exe serve)",
    "  - ngrok tunnel or local server on the configured baseUrl",
    "  - Gemma 3 4B model loaded in Ollama",
    "",
    "- To create/update config, run: /image init",
    "- To set the base URL (ngrok), run: /image url <url>",
    "- To set the API key, run: /image key",
    "- To set language hint, run: /image language <code>",
    "- To process an image, run: /image pick or /image paste",
    `- Shortcuts: ${DEFAULT_SHORTCUT} pick file, ${CLIPBOARD_SHORTCUT} paste from clipboard`,
    "- Output: raw OCR text wrapped with an OCR caveat",
  ].join("\n");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Extension entry point
// ---------------------------------------------------------------------------

export default function (pi: ExtensionAPI) {
  const startupConfig = getConfig();

  // ── Shortcut: Ctrl+Shift+O — pick & process image ──────────────────────
  pi.registerShortcut(startupConfig.shortcut as ReturnType<typeof Key.ctrlShift>, {
    description: "Pick an image and extract text via OCR",
    handler: async (ctx) => {
      try {
        await processImage(ctx);
      } catch (error) {
        ctx.ui.setStatus("image-input", undefined);
        ctx.ui.notify(`Image input error: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });

  pi.registerShortcut(CLIPBOARD_SHORTCUT, {
    description: "Paste clipboard image and extract text via OCR",
    handler: async (ctx) => {
      try {
        await processClipboardImage(ctx);
      } catch (error) {
        ctx.ui.setStatus("image-input", undefined);
        ctx.ui.notify(`Image input error: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });

  // ── Command: /image ────────────────────────────────────────────────────
  pi.registerCommand("image", {
    description: "Image OCR: pick | paste | config | key | url | language | init | help",
    handler: async (args, ctx) => {
      const input = (args || "pick").trim();
      const action = (input.split(/\s+/, 1)[0] || "pick").toLowerCase();
      const rest = input.slice(action.length).trim();

      try {
        if (action === "pick") {
          await processImage(ctx, rest);
          return;
        }

        if (action === "paste" || action === "clipboard" || action === "clip") {
          await processClipboardImage(ctx);
          return;
        }

        if (action === "config") {
          ctx.ui.notify(configSummary(getConfig()), "info");
          return;
        }

        if (action === "key") {
          let apiKey = rest.trim();
          if (!apiKey) {
            if (!ctx.hasUI) {
              ctx.ui.notify(`Run /image key in interactive pi, or edit ${CONFIG_PATH}.`, "error");
              return;
            }
            const placeholder = "Paste your API key (optional)";
            apiKey = (await ctx.ui.input("API key", placeholder))?.trim() ?? "";
          }
          if (!apiKey) {
            ctx.ui.notify("API key unchanged.", "warning");
            return;
          }
          writeConfigApiKey(apiKey);
          ctx.ui.notify(`API key saved in ${CONFIG_PATH}. Run /image config to verify.`, "info");
          return;
        }

        if (action === "url") {
          const url = rest.trim();
          if (!url) {
            const current = getConfig().baseUrl;
            ctx.ui.notify(`Current base URL: ${current}\nTo update, run: /image url <url>`, "info");
            return;
          }
          writeConfigBaseUrl(url);
          ctx.ui.notify(`Base URL updated to: ${url}\nRun /image config to verify.`, "info");
          return;
        }

        if (action === "language") {
          const lang = rest.trim();
          if (!lang) {
            const current = getConfig().language;
            ctx.ui.notify(`Current language: ${current}\nTo update, run: /image language <code>`, "info");
            return;
          }
          writeConfigLanguage(lang);
          ctx.ui.notify(`Language hint updated to: ${lang}\nRun /image config to verify.`, "info");
          return;
        }

        if (action === "init") {
          const existed = existsSync(CONFIG_PATH);
          writeConfigFile(loadConfigFile());
          ctx.ui.notify(`${existed ? "Updated" : "Created"} image input config: ${CONFIG_PATH}`, "info");
          return;
        }

        if (["help", "doctor"].includes(action)) {
          ctx.ui.notify(setupHelp(getConfig()), "info");
          return;
        }

        ctx.ui.notify("Usage: /image pick | paste | config | key | url | language | init | help", "error");
      } catch (error) {
        ctx.ui.setStatus("image-input", undefined);
        ctx.ui.notify(`Image command error: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });

  // ── Session start notification ─────────────────────────────────────────
  pi.on("session_start", (_event, ctx) => {
    const currentConfig = getConfig();
    if (currentConfig.baseUrl === DEFAULT_BASE_URL) {
      ctx.ui.notify(
        [
          `Image input loaded: ${startupConfig.shortcut} picks files, ${CLIPBOARD_SHORTCUT} pastes from clipboard.`,
          "Default baseUrl is set. Run /image url to configure your ngrok URL or local server.",
          `Config file: ${currentConfig.configPath}`,
        ].join("\n"),
        "warning",
      );
      return;
    }
    ctx.ui.notify(
      `Image input loaded: ${startupConfig.shortcut} picks & processes images. Endpoint: ${currentConfig.fullEndpointUrl}`,
      "info",
    );
  });
}
