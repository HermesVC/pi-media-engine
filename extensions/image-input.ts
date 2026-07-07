import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const CONFIG_PATH = path.join(homedir(), ".pi", "agent", "image-input.config.json");
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_ENDPOINT_SUFFIX = "/chat/completions"; // placeholder — configurable via /image endpoint
const DEFAULT_MODEL = "gpt-4o-mini";
const DEFAULT_SHORTCUT = Key.ctrlShift("O");

type JsonObject = Record<string, unknown>;

/**
 * image-input.config.json schema.
 * Minimal config: key, base URL, model, and a custom endpoint suffix.
 */
type ImageInputConfigFile = {
  apiKey: string;
  baseUrl: string;
  endpointSuffix: string;
  model: string;
};

/** Resolved runtime config (filled with defaults from file). */
type ImageInputConfig = {
  configPath: string;
  apiKey: string;
  baseUrl: string;
  endpointSuffix: string;
  fullEndpointUrl: string;
  model: string;
};

// ---------------------------------------------------------------------------
// Config helpers (same pattern as voice-input, but minimal)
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
    apiKey: stringField(root, "apiKey", defaults.apiKey).trim(),
    baseUrl: stringField(root, "baseUrl", defaults.baseUrl).trim() || DEFAULT_OPENAI_BASE_URL,
    endpointSuffix: stringField(root, "endpointSuffix", defaults.endpointSuffix).trim() || DEFAULT_ENDPOINT_SUFFIX,
    model: stringField(root, "model", defaults.model).trim() || DEFAULT_MODEL,
  };
}

function defaultConfigFile(): ImageInputConfigFile {
  return {
    apiKey: "",
    baseUrl: DEFAULT_OPENAI_BASE_URL,
    endpointSuffix: DEFAULT_ENDPOINT_SUFFIX,
    model: DEFAULT_MODEL,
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
    apiKey: fileConfig.apiKey.trim(),
    baseUrl: fileConfig.baseUrl.trim() || DEFAULT_OPENAI_BASE_URL,
    endpointSuffix: fileConfig.endpointSuffix.trim() || DEFAULT_ENDPOINT_SUFFIX,
    fullEndpointUrl: `${fileConfig.baseUrl.replace(/\/+$/, "")}${fileConfig.endpointSuffix}`,
    model: fileConfig.model.trim() || DEFAULT_MODEL,
  };
}

function writeConfigApiKey(apiKey: string) {
  if (/\r|\n/.test(apiKey)) throw new Error("apiKey must be a single-line value");
  const config = loadConfigFile();
  config.apiKey = apiKey.trim();
  writeConfigFile(config);
}

function writeConfigBaseUrl(url: string) {
  if (/\r|\n/.test(url)) throw new Error("baseUrl must be a single-line value");
  const config = loadConfigFile();
  config.baseUrl = url.trim();
  writeConfigFile(config);
}

function writeConfigEndpointSuffix(suffix: string) {
  if (/\r|\n/.test(suffix)) throw new Error("endpointSuffix must be a single-line value");
  const config = loadConfigFile();
  config.endpointSuffix = suffix.trim();
  writeConfigFile(config);
}

function writeConfigModel(model: string) {
  if (/\r|\n/.test(model)) throw new Error("model must be a single-line value");
  const config = loadConfigFile();
  config.model = model.trim();
  writeConfigFile(config);
}

// ---------------------------------------------------------------------------
// getTextFromImage — stub for the actual API call
// ---------------------------------------------------------------------------

/**
 * Extract text from an image file.
 *
 * This is a placeholder implementation. The real request format will be
 * determined later (likely JSON body with base64-encoded image, or
 * multipart/form-data). The endpoint and model are configurable via config.
 *
 * @param imagePath  - absolute path to the image file
 * @param config     - runtime configuration
 * @returns          - { text: string } extracted text from the image
 */
export async function getTextFromImage(
  imagePath: string,
  config: ImageInputConfig,
): Promise<{ text: string }> {
  // ── Stub ───────────────────────────────────────────────────────────────
  // TODO: Replace with actual API call.
  // Expected format: JSON body (to be confirmed).
  // Example placeholder:
  //
  //   const fs = require("fs");
  //   const imageBuffer = fs.readFileSync(imagePath);
  //   const base64Image = imageBuffer.toString("base64");
  //
  //   const response = await fetch(config.fullEndpointUrl, {
  //     method: "POST",
  //     headers: {
  //       "Content-Type": "application/json",
  //       "Authorization": `Bearer ${config.apiKey}`,
  //     },
  //     body: JSON.stringify({
  //       model: config.model,
  //       messages: [
  //         {
  //           role: "user",
  //           content: [
  //             { type: "text", text: "Extract all text from this image." },
  //             { type: "image_url", image_url: { url: `data:image/png;base64,${base64Image}` } },
  //           ],
  //         },
  //       ],
  //     }),
  //   });
  //
  //   const data = await response.json();
  //   return { text: data.choices?.[0]?.message?.content ?? "" };
  // ────────────────────────────────────────────────────────────────────────

  // For now, return a stub message so the UX still works.
  return {
    text: "[image-input] getTextFromImage is not yet implemented. The endpoint and request format are being configured.",
  };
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

function missingCredentialsMessage(): string {
  return [
    "Missing credentials in the image input config.",
    "Need API key. Run /image key to set it.",
    `Config file: ${CONFIG_PATH}`,
    "Run /image config to verify.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// File picker dialog — reusable across platforms
// ---------------------------------------------------------------------------

async function pickImageFile(ctx: ExtensionContext): Promise<string | null> {
  // Use the platform-native file picker through pi's UI.
  // The result is an absolute path to the selected image file.
  const filePath = await ctx.ui.openFilePicker({
    title: "Select an image",
    filters: [
      { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  return filePath ?? null;
}

// ---------------------------------------------------------------------------
// Main handler — pick image and transcribe
// ---------------------------------------------------------------------------

async function processImage(ctx: ExtensionContext) {
  if (!requireInteractiveUi(ctx, "processing")) return;
  const config = getConfig();

  // Pick file
  const filePath = await pickImageFile(ctx);
  if (!filePath) {
    ctx.ui.notify("No image selected.", "warning");
    return;
  }

  // Validate file exists and is readable
  try {
    statSync(filePath);
  } catch {
    ctx.ui.notify(`Cannot read file: ${filePath}`, "error");
    return;
  }

  ctx.ui.setStatus("image-input", ctx.ui.theme.fg("warning", "● processing image"));

  try {
    const result = await getTextFromImage(filePath, config);
    const finalText = wrapOcrTranscript(result.text, ctx.ui.getEditorText());
    insertIntoEditor(ctx, finalText);
    ctx.ui.setStatus("image-input", undefined);
    ctx.ui.notify(`OCR text inserted from: ${path.basename(filePath)}`, "info");
  } catch (error) {
    ctx.ui.setStatus("image-input", undefined);
    ctx.ui.notify(`Image processing error: ${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

// ---------------------------------------------------------------------------
// Commands & help
// ---------------------------------------------------------------------------

function configSummary(config: ImageInputConfig): string {
  return [
    "Image input config:",
    `- config file: ${config.configPath}${existsSync(config.configPath) ? "" : " (missing; run /image init to create it)"}`,
    `- apiKey: ${config.apiKey ? "set" : "missing"}`,
    `- baseUrl: ${config.baseUrl}`,
    `- endpointSuffix: ${config.endpointSuffix}`,
    `- fullEndpointUrl: ${config.fullEndpointUrl}`,
    `- model: ${config.model}`,
    "- Commands:",
    "  /image pick     — open file picker and process image",
    "  /image config   — show current configuration",
    "  /image key      — set or replace the API key",
    "  /image url      — update base URL",
    "  /image endpoint — set custom endpoint suffix (e.g. /v1/chat/completions)",
    "  /image model    — set model name",
    "  /image init     — create/update config file",
    "  /image help     — show this help",
  ].join("\n");
}

function setupHelp(config = getConfig()): string {
  return [
    "pi Media Engine (OCR) setup:",
    `- Current endpoint: ${config.fullEndpointUrl}`,
    `- Model: ${config.model}`,
    `- Config file: ${config.configPath}`,
    "- To create/update the JSON config file, run: /image init",
    "- To set the API key, run: /image key",
    "- To change the base URL, run: /image url <url>",
    "- To set a custom endpoint suffix, run: /image endpoint <suffix>",
    "- To change the model, run: /image model <model-name>",
    "- To process an image, run: /image pick (or use shortcut)",
    "- Output: raw OCR text wrapped with an OCR caveat",
  ].join("\n");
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

  // ── Command: /image ────────────────────────────────────────────────────
  pi.registerCommand("image", {
    description: "Image OCR: pick | config | key | url | endpoint | model | init | help",
    handler: async (args, ctx) => {
      const input = (args || "pick").trim();
      const action = (input.split(/\s+/, 1)[0] || "pick").toLowerCase();
      const rest = input.slice(action.length).trim();

      try {
        if (action === "pick") {
          await processImage(ctx);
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
            const placeholder = "Paste your API key";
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

        if (action === "endpoint") {
          const suffix = rest.trim();
          if (!suffix) {
            const current = getConfig().endpointSuffix;
            ctx.ui.notify(`Current endpoint suffix: ${current}\nTo update, run: /image endpoint <suffix>`, "info");
            return;
          }
          writeConfigEndpointSuffix(suffix);
          ctx.ui.notify(`Endpoint suffix updated to: ${suffix}\nRun /image config to verify.`, "info");
          return;
        }

        if (action === "model") {
          const model = rest.trim();
          if (!model) {
            const current = getConfig().model;
            ctx.ui.notify(`Current model: ${current}\nTo update, run: /image model <model-name>`, "info");
            return;
          }
          writeConfigModel(model);
          ctx.ui.notify(`Model updated to: ${model}\nRun /image config to verify.`, "info");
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

        ctx.ui.notify("Usage: /image pick | config | key | url | endpoint | model | init | help", "error");
      } catch (error) {
        ctx.ui.setStatus("image-input", undefined);
        ctx.ui.notify(`Image command error: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });

  // ── Session start notification ─────────────────────────────────────────
  pi.on("session_start", (_event, ctx) => {
    const currentConfig = getConfig();
    if (currentConfig.apiKey) {
      ctx.ui.notify(
        `Image input loaded: ${startupConfig.shortcut} picks & processes images. Endpoint: ${currentConfig.fullEndpointUrl}`,
        "info",
      );
      return;
    }
    ctx.ui.notify(
      [
        `Image input loaded: ${startupConfig.shortcut} picks & processes images.`,
        "API key is missing. Run /image key to set it.",
        `Config file: ${currentConfig.configPath}`,
      ].join("\n"),
      "warning",
    );
  });
}
