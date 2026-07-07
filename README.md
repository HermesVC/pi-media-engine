# pi Media Engine

Image text extraction (OCR) for [pi](https://pi.dev/) — extract text from images via a configurable OCR endpoint.

## Why use it?

Need to grab text from a screenshot, photo of a document, or any image? `pi-media-engine` picks an image file and sends it to your configured OCR endpoint to extract the text.

## Features

- **One-key image pick**: `Ctrl+Shift+O` opens a file picker, processes the image, and inserts the extracted text into the editor
- **Editor-safe workflow**: text is pasted into the current editor only — no auto-submit
- **Configurable OCR server URL**: set your ngrok tunnel or local server via `/image url`
- **Multi-format images**: supports PNG, JPG, JPEG, WebP, BMP, GIF
- **Raw output**: inserts the raw extracted text with an OCR caveat — no model rewriting
- **Retry logic**: automatic retry on 503 and network errors (max 2 attempts, 5–10s backoff)

## Install

```bash
pi install file:E:/Software/OpenServer/domains/automations/pi-media-engine
```

Update later with:

```bash
pi update file:E:/Software/OpenServer/domains/automations/pi-media-engine
```

Restart pi after installing or updating.

## First-time setup

1. Install the extension:

   ```bash
   pi install file:E:/Software/OpenServer/domains/automations/pi-media-engine
   ```

2. Restart pi.

3. Create the config:

   ```text
   /image init
   ```

4. Set your ngrok URL (or local server):

   ```text
   /image url https://YOUR-ID.ngrok-free.app
   ```

5. (Optional) Set a language hint for better OCR results:

   ```text
   /image language en
   ```

6. Check that pi sees your setup:

   ```text
   /image config
   ```

7. Press `Ctrl+Shift+O`, select an image, and the extracted text will appear in the editor.

## Use

Press:

```text
Ctrl+Shift+O
```

Then select an image file. The extracted text appears in the editor at your cursor.

Useful commands:

```text
/image pick       — open file picker and process image
/image config     — show current configuration
/image key        — set or replace the API key (optional)
/image url        — update base URL (ngrok or local)
/image language   — set language hint (default: ru)
/image init       — create/update config file
/image help       — show setup help
```

## Inserted text format

The extension inserts a concise caveat saying the OCR may contain errors, then appends the raw extracted text unchanged. When you process multiple images in the same unsent draft, the caveat is kept to a single copy.

## API specification

**Endpoint:** `POST {baseUrl}/ocr`
**Content-Type:** `multipart/form-data`

### Request fields

| Field  | Type   | Required | Description              |
|--------|--------|----------|--------------------------|
| `file` | binary | Yes      | Image file (field name: `file`, filename: `photo.jpg`) |
| `language` | string | No | Language hint (default: `ru`) |

### Request headers

| Header                      | Value        | Description                     |
|-----------------------------|--------------|---------------------------------|
| `ngrok-skip-browser-warning` | `true`      | Required for ngrok free tier    |
| `Authorization`             | `Bearer <key>` | Optional, if API key is set |

### Response

```json
{ "text": "extracted text here" }
```

- HTTP 200 with `"text": ""` is valid (no text found in image)
- Retry on: HTTP 503, network errors (max 2 attempts, exponential backoff 5s → 10s)
- Do NOT retry on: HTTP 400

### Timeout

- Read timeout: 300 seconds (ngrok free tier limit)
- Large images (>10–20 MB) may slow CPU inference — consider resizing to ~2000px on longest side

## Configuration

Config file: `~/.pi/agent/image-input.config.json`

```json
{
  "baseUrl": "http://127.0.0.1:8089",
  "apiKey": "",
  "language": "ru"
}
```

- `baseUrl`: Base URL of the OCR server (ngrok tunnel or local). Default is `http://127.0.0.1:8089`.
- `apiKey`: Optional API key for the endpoint.
- `language`: Language hint sent to the OCR endpoint. Default is `ru`.

## Server requirements

The OCR service requires:

1. **Ollama** running (`D:\Ollama\app\ollama.exe serve`)
2. **Whisper server** on port 8089 (`server.py`)
3. **ngrok** tunnel (if external access needed) — check at `http://127.0.0.1:4040`

Note: OCR and Whisper share CPU/RAM. Concurrent requests may timeout — use sequential processing.

## Development

```bash
# After creating the extension locally:
pi install file:E:/Software/OpenServer/domains/automations/pi-media-engine
```

## Links

- [pi extensions documentation](https://pi.dev/docs/extensions)
