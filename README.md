# pi Media Engine

Image text extraction (OCR) for [pi](https://pi.dev/) — extract text from images via a configurable endpoint.

## Why use it?

Need to grab text from a screenshot, photo of a document, or any image? `pi-media-engine` picks an image file and sends it to your configured endpoint to extract the text.

## Features

- **One-key image pick**: `Ctrl+Shift+O` opens a file picker, processes the image, and inserts the extracted text into the editor
- **Editor-safe workflow**: text is pasted into the current editor only — no auto-submit
- **Configurable endpoint**: set any API endpoint via `/image endpoint <suffix>`
- **Multi-format images**: supports PNG, JPG, JPEG, WebP, BMP, GIF
- **Raw output**: inserts the raw extracted text with an OCR caveat — no model rewriting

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

4. Set your API key (if required by your endpoint):

   ```text
   /image key
   ```

5. (Optional) Configure the endpoint and model:

   ```text
   /image endpoint /v1/chat/completions
   /image model gpt-4o-mini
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
/image key        — set or replace the API key
/image url        — update base URL
/image endpoint   — set custom endpoint suffix (e.g. /v1/chat/completions)
/image model      — set model name
/image init       — create/update config file
/image help       — show setup help
```

## Inserted text format

The extension inserts a concise caveat saying the OCR may contain errors, then appends the raw extracted text unchanged. When you process multiple images in the same unsent draft, the caveat is kept to a single copy.

## Configuration

Config file: `~/.pi/agent/image-input.config.json`

```json
{
  "apiKey": "",
  "baseUrl": "https://api.openai.com/v1",
  "endpointSuffix": "/v1/chat/completions",
  "model": "gpt-4o-mini"
}
```

- `apiKey`: API key for the endpoint (if required).
- `baseUrl`: Base URL of the API server. Default is `https://api.openai.com/v1`.
- `endpointSuffix`: Endpoint path appended to baseUrl. Default is `/v1/chat/completions`.
- `model`: Model name to use for processing. Default is `gpt-4o-mini`.

## Development

```bash
# After creating the extension locally:
pi install file:E:/Software/OpenServer/domains/automations/pi-media-engine
```

## Links

- [pi extensions documentation](https://pi.dev/docs/extensions)
