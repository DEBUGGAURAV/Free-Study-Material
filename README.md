# Free Study Material — Academic Cloud & Notes Vault

A full-stack academic notes platform built with **React 18 + Vite**, **Express / Node.js**, **Cloudflare Workers Edge Load Balancing**, **Turso LibSQL**, **MongoDB Atlas**, and **Firebase Firestore** disaster recovery, paired with dedicated **Telegram** and **Meta WhatsApp Cloud API** student study bots.

---

## Architecture Overview

- **Frontend (SPA & PWA):** Vite + React 18 (`src/`, `app/index.html`, `public/install.html`), hosted on Cloudflare Pages (`freestudymaterial.pages.dev`).
- **Edge Load Balancer (`cloudflare-worker/worker.js`):**
  - **3-Node Round-Robin** across 3 Render backend nodes (`freestudymaterial`, `freestudymaterial1`, `freestudymaterial2`) with automatic cascade failover (`3 -> 2 -> 1`).
  - **Note-ID Affinity** on `/api/notes/:id/...` streams to maximize Tier-3 SSD cache hits.
  - Auto-deployed via GitHub Actions (`.github/workflows/deploy-cloudflare-worker.yml`).
- **Backend (`src/server.js`):** Node.js >= 20 Express API + WebSocket chat (`/ws/chat`), PDF compression (`pdf-lib`), WebP thumbnails (`sharp`), and AES-256-GCM field encryption (`src/utils/cryptoVault.js`).
- **Multi-Tier Storage & Cache:**
  - **Turso LibSQL:** Edge cache for notes (`tursoNotesCacheService.js`), users (`tursoUserCacheService.js`), notices, and support tickets (`helpTicketService.js`).
  - **MongoDB Atlas + Firebase Firestore:** Primary persistence and cluster-locked daily `03:30 AM IST` Gzip disaster recovery (`googleCloudDisasterRecoveryService.js`).

---

## Key Features

- **Notes Vault & Virtual PDF Reader:** Branch/year/subject filtering, full-text search (`minisearch`), AI Study Pod, Mermaid visual diagrams, and A4 cheat-sheet export.
- **Direct PWA Install (`/install`):** Zero-login-wall install page (`public/install.html`) with `beforeinstallprompt` support.
- **Telegram Student Chat Bot (`src/services/telegramMiniAppBotService.js`):**
  - Private-chat-only bot with Firestore atomic `update_id` locking (`telegram_bot_locks`).
  - **Auth:** 2-option Login (1-Tap Telegram Number `request_contact` or Email + Password with lockout guard), 2-option Registration (Telegram Number or Email OTP), and 2-option Forgot Password.
  - **Notes:** Login-gated Search with interactive multi-select Checklist (`☑️ Select All`, `📥 Download Selected`, `👁️ View Selected`) and Single/Multiple PDF Upload (`/upload`).
  - **Study Tools:** AI Doubt Mode (`ask`), Public & Private Invite-Code Chat Rooms (`/chat` with message delete), Profile Update (`/profile`), and Support Tickets (`/help`).
  - **Admin Controls:** `/boton`, `/botoff`, and Admin Panel 1-click ON/OFF toggle (`POST /api/telegram-app/toggle`).
- **Meta WhatsApp Cloud API Bot (`src/routes/whatsapp.js`):**
  - Webhook signature verification (`X-Hub-Signature-256`) with `Cache-Control: no-store`.
  - Sends actual PDF documents directly in WhatsApp on `search <topic>`, plus Login, Register, Forgot Password, Upload, AI Doubt, Public/Private Chat, Profile, Help Tickets, and Admin ON/OFF.
- **Admin Dashboard (`src/components/admin/`):**
  - Real-time 3-Node Cluster Hardware & Round-Robin Traffic Telemetry (`clusterTelemetryService.js`).
  - Security Bot tab with 1-click Telegram & WhatsApp Study Bot ON/OFF switches (`TabSecurityBot.jsx`).
  - Cluster-Safe Firebase Recovery Console with live IST Last Backup & Last Restore timestamps (`TabDatabase.jsx`).

---

## Local Development

```bash
# Install dependencies
npm install

# Run backend server (port 5000)
npm start

# Run backend in watch mode
npm run dev

# Run Vite frontend dev server
npm run client

# Production frontend build
npm run build
```

---

## Environment Variables (Names Only)

Configure these in `.env` (never commit `.env`):

- **Core / Security:** `PORT`, `JWT_SECRET`, `CRYPTO_MASTER_KEY`, `ADMIN_EMAIL`, `MAIN_ADMIN_EMAIL`, `ADMIN_PASSWORD`
- **Databases:** `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `MONGODB_URI`, `TURSO_CACHE_DATABASE_URL`, `TURSO_CACHE_AUTH_TOKEN`, `TURSO_CHAT_DATABASE_URL`, `TURSO_CHAT_AUTH_TOKEN`
- **Telegram Bots:** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_MINI_APP_BOT_TOKEN` (or `TELEGRAM_STUDENT_BOT_TOKEN`), `TELEGRAM_STUDENT_BOT_LOCAL_POLL` (`true` to poll locally)
- **WhatsApp Cloud API:** `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`
- **AI Providers:** `NVIDIA_API_KEY`, `GITHUB_TOKEN`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`
- **GitHub Actions (Cloudflare Deploy):** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
