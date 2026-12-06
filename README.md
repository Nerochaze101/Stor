# AssetVault MCP

A remote Model Context Protocol (MCP) & OpenAPI 3.1 asset store using **Streamable HTTP** (`@modelcontextprotocol/sdk`) and REST (`/api/ai/*`) that stores binary assets (3D models, textures, audio, images, videos, rules) in Google Cloud Storage (with a local `./data` fallback) and streams them to **Claude, ChatGPT, Cursor, and custom AI agents** in **768 KiB** base64 chunks via byte-range reads.

## Features

- **Streamable HTTP MCP endpoint** (`/mcp` or `/mcp/<MCP_SECRET>`, plus `Authorization: Bearer <MCP_SECRET>`) supporting `POST`, `GET`, `DELETE`, and CORS `OPTIONS`
- **OpenAPI 3.1 REST API for ChatGPT & Agents** (`/openapi.json` & `/api/ai/*`) supporting ChatGPT Custom GPT Actions, curl, and custom agents
- **MCP & OpenAPI Tools**:
  - `get_rules` / `GET /api/ai/rules`: active project rules enforced in MCP `instructions` and REST
  - `list_assets` / `GET /api/ai/assets`: paginated (`limit` default `50`), filterable by `category`, `tag`, and `search`
  - `get_asset_info` / `GET /api/ai/assets/:id`: full metadata record for one asset
  - `get_text_asset` / `GET /api/ai/assets/:id/text`: plain UTF-8 text/markdown/json reader
  - `get_chunk` / `GET /api/ai/assets/:id/chunks/:index`: byte-range read of `786,432` raw bytes (`768 KiB`) encoded as ~1 MiB base64 text
  - `start_upload`, `upload_chunk`, `finish_upload`, `save_asset`, `/api/ai/uploads/*`, `/mcp/upload`: upload generated videos back to `/admin`
- **Storage**: Google Cloud Storage (`BUCKET_NAME`) or local `DATA_DIR` / `./data` directory when `BUCKET_NAME` is unset; in-memory metadata cache with side-by-side `<id>.bin` and `<id>.meta.json` files
- **Mobile-friendly Admin Console (`/admin`)**: multi-file upload with per-file progress bars, **Videos Ready to Play** HTML5 Range-streaming player, **AI Rules & Instructions** editor, search & category filtering, metadata editing, binary file replacement, and two-step delete confirmation
- **Health check**: `GET /healthz`

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `BUCKET_NAME` | No | Unset (`./data` fallback) | Google Cloud Storage bucket name for persistent asset and metadata storage. |
| `GCS_CREDENTIALS_JSON` | No (needed for GCS outside GCP, e.g. Render) | Unset | Raw JSON string of a GCP service account key with Storage Object Admin access to `BUCKET_NAME`. |
| `DATA_DIR` | No | `./data` | Local storage directory path when `BUCKET_NAME` is unset (e.g. `/var/data` for a Render Persistent Disk). |
| `ADMIN_PASSWORD` | Yes (recommended) | Unset (first-run claim in preview) | Password protecting the `/admin` web console. Set this in Render / Cloud Run environment variables. |
| `MCP_SECRET` | No | Unset (`/mcp` & `/api/ai/*`) | Optional shared secret. When set, protects `/mcp` (via `/mcp/<MCP_SECRET>` or `Authorization: Bearer <MCP_SECRET>`) and `/api/ai/*` (via `Authorization: Bearer <MCP_SECRET>`). |
| `MAX_UPLOAD_MB` | No | `100` | Maximum upload size per file in megabytes (minimum 100 MB). |
| `PORT` | No | `3000` (Render uses `10000`, Cloud Run uses `8080`) | HTTP listen port. |
| `SESSION_SECRET` | No | Random in-memory 32-byte key | Optional HMAC key for signing `/admin` Bearer session tokens across server restarts. |

---

## Deploying to Render

This repository includes a `render.yaml` Blueprint and `Dockerfile` ready for Render.

### Option 1: Deploy via Render Blueprint (`render.yaml`)

1. Push this project to a GitHub or GitLab repository.
2. In the [Render Dashboard](https://dashboard.render.com/), click **New +** -> **Blueprint** and select your repository.
3. Render automatically detects `render.yaml`, builds using the `Dockerfile`, and configures `/healthz` as the health check path.
4. Set your environment variables when prompted (or in the service's **Environment** tab):
   - `ADMIN_PASSWORD`: your admin login password
   - `MCP_SECRET`: *(optional)* random secret string (`openssl rand -hex 24`)

### Option 2: Manual Web Service (Node.js or Docker)

1. In Render, click **New +** -> **Web Service** and connect your repository.
2. Choose **Docker** (uses `Dockerfile` automatically) **or Node** (`package.json` specifies Node `>=22.0.0`):
   - **Build Command** (Node): `npm install && npm run build`
   - **Start Command** (Node): `npm start`
   - **Health Check Path**: `/healthz`
3. Add environment variables in **Environment**:
   - `NODE_ENV=production`
   - `ADMIN_PASSWORD=<your-password>`
   - `MCP_SECRET=<optional-secret>`
   - `MAX_UPLOAD_MB=100`

### Persistent Storage on Render

Render's ephemeral container filesystem resets on redeploys unless you configure persistent storage using either option below:

- **Option A — Render Persistent Disk (Starter+ plan)**:
  1. In your Render service, go to **Disks** -> **Add Disk**, mount path `/var/data`.
  2. Set `DATA_DIR=/var/data` in **Environment**.
- **Option B — Google Cloud Storage (works on Render Free tier too)**:
  1. Create a GCS bucket and a GCP service account with **Storage Object Admin** (`roles/storage.objectAdmin`), and download its JSON key.
  2. Set `BUCKET_NAME=<your-bucket-name>` and `GCS_CREDENTIALS_JSON=<contents-of-json-key>` in Render's **Environment**.

Once deployed, your Render service provides a public HTTPS URL like `https://asset-vault-mcp.onrender.com`, which works with Claude (`/mcp`), ChatGPT Custom GPT Actions (`/openapi.json`), and ChatGPT / Cursor MCP (`/mcp`).

---

## Deploying to Google Cloud Run from AI Studio

1. **Create a Cloud Storage bucket** (for persistent storage across container restarts):
   ```bash
   gcloud storage buckets create gs://YOUR_ASSET_BUCKET --location=us-central1
   ```
2. **Deploy from AI Studio**:
   - Click **Deploy to Cloud Run** in Google AI Studio (or deploy with `gcloud run deploy asset-vault-mcp --source . --region us-central1 --allow-unauthenticated`).
   - Configure the service environment variables in Cloud Run / AI Studio Secrets:
     - `BUCKET_NAME=YOUR_ASSET_BUCKET`
     - `ADMIN_PASSWORD=<strong-admin-password>`
     - `MCP_SECRET=<optional-random-secret>`
     - `MAX_UPLOAD_MB=100`
3. **Grant GCS access to the Cloud Run service account**:
   - Ensure the Cloud Run runtime service account has **Storage Object Admin** (`roles/storage.objectAdmin`) on `gs://YOUR_ASSET_BUCKET`:
     ```bash
     gcloud storage buckets add-iam-policy-binding gs://YOUR_ASSET_BUCKET \
       --member="serviceAccount:YOUR_PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
       --role="roles/storage.objectAdmin"
     ```
4. **Verify health**:
   ```bash
   curl https://YOUR-CLOUD-RUN-URL/healthz
   ```

---

## Connecting to ChatGPT, Claude & Other AIs

### 1. ChatGPT Custom GPT Actions (OpenAPI 3.1)

1. In ChatGPT, go to **Explore GPTs** -> **Create** -> **Configure** -> **Create new action**.
2. Click **Import from URL** and enter:
   ```
   https://YOUR-APP-URL/openapi.json
   ```
3. Under **Authentication**:
   - If `MCP_SECRET` is **unset**: leave **None**.
   - If `MCP_SECRET` is **set**: select **API Key**, Auth Type **Bearer**, and paste your `MCP_SECRET`.
4. Add a short line to your GPT's Instructions:
   > Always call `getRules` first before generating scenes, code, or videos, and strictly obey every returned rule. Upload finished videos back using `saveAsset` or `startUpload` / `uploadChunk` / `finishUpload`.

### 2. ChatGPT MCP, Cursor, Windsurf & Generic MCP Clients

1. Add a remote **Streamable HTTP** MCP server pointing to:
   ```
   https://YOUR-APP-URL/mcp
   ```
2. If `MCP_SECRET` is set, either pass header `Authorization: Bearer YOUR_MCP_SECRET` or use the path URL `https://YOUR-APP-URL/mcp/YOUR_MCP_SECRET`.

### 3. Claude Custom Connector

1. Open **Claude** -> **Settings** -> **Connectors** -> **Add custom connector**.
2. Paste your exact public HTTPS MCP URL:
   - **Without `MCP_SECRET`**: `https://YOUR-APP-URL/mcp`
   - **With `MCP_SECRET` configured**: `https://YOUR-APP-URL/mcp/YOUR_MCP_SECRET`
3. Save the connector and allow the tools (`get_rules`, `list_assets`, `get_asset_info`, `get_text_asset`, `get_chunk`, `start_upload`, `upload_chunk`, `finish_upload`, `save_asset`).

### Using `MCP_SECRET`

Both authentication styles are supported simultaneously: path-segment auth (`/mcp/<MCP_SECRET>`) for connectors that cannot send custom headers, and `Authorization: Bearer <MCP_SECRET>` (or `X-MCP-Secret`) for ChatGPT Custom GPT Actions (`/api/ai/*`), ChatGPT MCP, Cursor, and API clients.

---

## Project Rules for All AI Tools

1. Open `/admin` and use the **AI Rules & Instructions** panel to either upload a rules file (`.md`, `.txt`, `.json`, `.yaml`) or paste and save your rules directly.
2. Any asset saved with category `rules` is automatically:
   - Embedded directly in the MCP server's `instructions` sent to MCP clients (Claude, ChatGPT MCP, Cursor) on connection.
   - Returned by `get_rules` (MCP) and `GET /api/ai/rules` / `getRules` (OpenAPI for ChatGPT Custom GPT Actions).

---

## Sending Generated Videos Back to the Admin Dashboard

When Claude, ChatGPT, or an AI-built web app generates a video (`.mp4`, `.webm`, `.mov`), it can send the video back in three ways so it appears in `/admin` ready to play:

1. **Via MCP Tools (Claude, ChatGPT MCP, Cursor)**:
   - Large videos: `start_upload` -> `upload_chunk` (768 KiB base64 chunks) -> `finish_upload`.
   - Smaller clips: `save_asset({ filename, base64, mimeType, category: "video" })`.
2. **Via OpenAPI / REST API (ChatGPT Custom GPT Actions & Agents)**:
   - `POST /api/ai/assets` (single base64 payload) or `POST /api/ai/uploads/start` -> `POST /api/ai/uploads/:uploadId/chunks/:index` -> `POST /api/ai/uploads/:uploadId/finish`.
3. **Direct Multipart Upload from an AI-Generated Web Page (`FormData`)**:
   - `POST https://YOUR-APP-URL/mcp/upload` (or `/mcp/<MCP_SECRET>/upload`, or `Authorization: Bearer <MCP_SECRET>`) with multipart `file` plus optional `category`, `tags`, `description`.

Any uploaded video appears under **Videos Ready to Play** in `/admin` with an inline HTML5 Range-streaming video player and download button.

---

## Uploading Files from a Phone

1. Open `https://YOUR-CLOUD-RUN-URL/admin` in your mobile browser (Safari or Chrome).
2. Sign in with `ADMIN_PASSWORD`.
3. Tap **Choose Files** and pick one or multiple files from your phone's **Files**, **iCloud Drive**, **Google Drive**, or **Photos** (any file type is accepted).
4. Review or edit each file's **Category** (auto-suggested from the file extension), comma-separated **Tags**, and **Description**.
5. Tap **Upload Files** to watch per-file progress bars complete.

---

## Local Development & Verification Test

Start the development server on port `3000`:

```bash
npm install
npm run dev
```

Upload at least one file via `http://localhost:3000/admin`, then run the MCP verification script (which connects over Streamable HTTP, lists assets, downloads every chunk of an asset, reassembles the bytes, and verifies the `sha256` checksum):

```bash
npm run test:mcp
```

To test against a deployed Cloud Run URL (or a specific asset ID):

```bash
MCP_URL=https://YOUR-CLOUD-RUN-URL/mcp MCP_SECRET=your-secret npm run test:mcp
```
