# Build Server — Self-Service Hosting Platform Powered by Redmi 9i (Termux)

A Vercel-like self-service hosting platform where users register, paste a GitHub repository URL, review auto-detected build settings, add environment variables, and click **Deploy**. The actual Git clone, dependency installation, build, process supervision, health check, and reverse proxy routing run automatically on your **Redmi 9i running Termux**.

## Architecture

- **Frontend (`frontend/`)**: React + TypeScript + Vite + Tailwind CSS + Axios (hosted on **Vercel**).
- **Backend (`backend/`)**: Node.js + Express.js + REST APIs + Server-Sent Events (SSE) + `http-proxy` (hosted on **Redmi 9i via Termux**, bound to `127.0.0.1`).
- **Database & Sync**: Local persistent JSON-WAL store (`backend/data/db.json` + `sync-queue.jsonl`) on the phone, with automatic synchronization to **PostgreSQL** when `DATABASE_URL` is configured.
- **Public Routing**: Built-in reverse proxy (`/apps/<slug>/` and `<slug>.<BASE_DOMAIN>`) + single **Named Cloudflare Tunnel** (`cloudflared-config.yml` auto-updated per deployment).

## Local Development & Verification

1. **Start the Backend**:
   ```bash
   cd backend
   cp .env.example .env
   npm install
   npm start
   ```
   Default seeded admin login: `admin@buildserver.local` / `admin1234` (change `ADMIN_EMAIL` / password in production).

2. **Start the Frontend**:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open `http://localhost:5173`.

## Redmi 9i Termux Deployment (One-Time Setup)

Run the included setup script once inside Termux (non-root):
```bash
bash scripts/termux-setup.sh
```
Then authenticate your single Named Cloudflare Tunnel once:
```bash
cloudflared tunnel login
cloudflared tunnel create redmi-build-server
cloudflared tunnel route dns redmi-build-server api.yourdomain.com
cloudflared tunnel run --config backend/data/cloudflared-config.yml redmi-build-server
```

## Hosting the Dashboard on Vercel

1. Import the `frontend/` directory into Vercel.
2. Set environment variable `VITE_API_BASE_URL=https://api.yourdomain.com` (your Named Cloudflare Tunnel API hostname).
3. Deploy. Vercel only serves the static React dashboard; all user builds and apps run on your Redmi 9i.

## Security & Phase 9 VPS Worker Migration

- **Prototype Guardrails**: Strict HTTPS GitHub URL validation, branch regex, workspace path confinement, shell-operator rejection, AES-256-GCM encrypted env vars with log redaction, rate limiting, `MAX_CONCURRENT_BUILDS=1`, `BUILD_TIMEOUT_MS=300000`, and `PROTOTYPE_RESTRICT_REPOS` allowlist in the Admin Console.
- **Migrating to Isolated VPS Containers**: Before opening to arbitrary untrusted public users, move `backend/src/engine/deployer.js` and `processManager.js` to spawn ephemeral Docker/Podman containers (`--network=none` during build or egress-filtered, `--memory=512m`, `--cpus=0.5`, `--read-only` rootfs) on a Linux VPS, while keeping the same REST + SSE contract.
