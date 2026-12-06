# Build Server — Self-Service Hosting Platform Powered by Redmi 9i (Termux)

A self-hosted, Vercel-style deployment platform where users register, paste a GitHub repository URL, review auto-detected build settings, add environment variables, and click **Deploy**. The Git clone, dependency installation, build, process supervision, health check, and reverse proxy routing run automatically on your **Redmi 9i Android phone** using **Termux, Node.js, PM2, and a Named Cloudflare Tunnel**.

---

## 1. Project Architecture

- **Frontend (`frontend/`)**: React, TypeScript, Vite, Tailwind CSS, Axios (hosted on Vercel or locally).
- **Backend (`backend/`)**: Node.js, Express.js, REST APIs, Server-Sent Events (SSE), and `http-proxy` reverse proxy bound to `127.0.0.1:3001`.
- **Database & Persistence**: Local persistent JSON-WAL store (`backend/data/db.json` + `sync-queue.jsonl`) on the phone, with optional synchronization to **PostgreSQL** (`DATABASE_URL`).
- **Public Routing**: Built-in reverse proxy (`/apps/<slug>/` path mode or `<slug>.<BASE_DOMAIN>` subdomain mode) exposed through a single **Named Cloudflare Tunnel** (`backend/data/cloudflared-config.yml`).

---

## 2. Prerequisites for Windows Development

- **Node.js** `>= 18.0.0` (tested on Node 24)
- **Git**
- Optional: **PostgreSQL** if testing external DB synchronization

---

## 3. Termux Installation Instructions (Redmi 9i)

1. Install **Termux** and **Termux:Boot** from **F-Droid** (not the Google Play Store).
2. Open Termux (never run as root) and grant storage access:
   ```bash
   termux-setup-storage
   ```
3. Clone the repository and run the setup script:
   ```bash
   pkg update -y && pkg install -y git
   git clone https://github.com/vivekbhojyan/Server.git ~/Server
   cd ~/Server
   bash scripts/termux-setup.sh
   ```
   The script installs `nodejs-lts`, `git`, `cloudflared`, and `pm2`, runs `npm ci --omit=dev`, generates a random `JWT_SECRET` if `backend/.env` does not exist, acquires `termux-wake-lock`, and configures PM2 + Termux:Boot.

---

## 4. Secure `.env` Creation

Never commit `.env` files. Copy `backend/.env.example` to `backend/.env` and set strong values:

```bash
cd backend
cp .env.example .env
```

Generate a 64-character random `JWT_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Required/key variables in `backend/.env`:
- `JWT_SECRET`: 32+ character random hex string (mandatory in production).
- `ADMIN_EMAIL` and `ADMIN_INITIAL_PASSWORD`: Used **only** on first run when no admin exists yet.
- `PROTOTYPE_RESTRICT_REPOS=true`: Enforces repository allowlisting by default.
- `FRONTEND_ORIGIN`: Set to your Vercel frontend URL in production (e.g., `https://your-app.vercel.app`).
- `CLOUDFLARE_TUNNEL_ID`: Your Named Cloudflare Tunnel UUID.

---

## 5. Initial Administrator Setup

There is **no hardcoded default admin password**. Initialize the first administrator in one of two ways:

1. **Via environment variables on first boot**: Set `ADMIN_EMAIL` and `ADMIN_INITIAL_PASSWORD` (>= 8 characters) in `backend/.env` before starting the backend. The password is hashed with `bcryptjs` and never stored in plaintext. Existing admin credentials are never overwritten on restart.
2. **Via first-run setup endpoint** (if `ADMIN_INITIAL_PASSWORD` was omitted): Send `POST /api/auth/setup-admin` with `{ "name", "email", "password" }`. This endpoint automatically locks (`403 Forbidden`) once an administrator exists.

---

## 6. Repository Allowlisting

By default, `PROTOTYPE_RESTRICT_REPOS=true` blocks arbitrary repositories. You can permit repositories in two ways:
- **Admin Console**: Sign in as an administrator and add approved HTTPS GitHub URLs under **Admin Console → Approved Repositories Allowlist** (`POST /api/admin/approved-repos`).
- **Environment Prefix**: Set `ALLOWED_REPO_PREFIXES=https://github.com/your-org/` in `backend/.env` (trailing slash matches an owner/organization prefix; without a trailing slash, only an exact repository URL matches).

Regular users cannot approve repositories or elevate their role.

---

## 7. Backend Startup

**Windows (local development):**
```powershell
cd backend
npm ci
npm start
```

**Redmi 9i (Termux with PM2):**
```bash
cd ~/Server/backend
pm2 start src/index.js --name build-server-api --cwd ~/Server/backend
pm2 save
```

Verify health:
```bash
curl http://127.0.0.1:3001/api/health
```

---

## 8. Frontend Development and Build

```bash
cd frontend
npm ci
npm run dev      # Local dev server on http://localhost:5173
npm run build    # Production TypeScript + Vite build into frontend/dist/
```

For Vercel hosting, deploy `frontend/` and set `VITE_API_BASE_URL=https://api.yourdomain.com`.

---

## 9. Cloudflare Named Tunnel Setup

Do **not** use Quick Tunnels (`trycloudflare.com`) for permanent hosting. Use a single Named Cloudflare Tunnel:

1. Authenticate once on your phone:
   ```bash
   cloudflared tunnel login
   ```
2. Create the named tunnel:
   ```bash
   cloudflared tunnel create redmi-build-server
   ```
3. Copy the printed Tunnel UUID into `backend/.env` (`CLOUDFLARE_TUNNEL_ID=<UUID>`), ensure the credentials JSON exists at `$HOME/.cloudflared/<UUID>.json` (or set `CLOUDFLARE_CREDENTIALS_FILE` to an absolute path), and restart the backend to regenerate `backend/data/cloudflared-config.yml`:
   ```bash
   pm2 restart build-server-api
   ```
4. Route DNS records:
   ```bash
   cloudflared tunnel route dns redmi-build-server api.yourdomain.com
   cloudflared tunnel route dns redmi-build-server "*.yourdomain.com"
   ```
5. Start the tunnel with PM2 using the exact config-before-run syntax:
   ```bash
   pm2 start cloudflared --name cloudflare-tunnel -- tunnel --config ~/Server/backend/data/cloudflared-config.yml run redmi-build-server
   pm2 save
   ```

To preserve custom ingress rules across automatic regenerations, place them between `# BEGIN CUSTOM INGRESS` and `# END CUSTOM INGRESS` comments in `backend/data/cloudflared-config.yml`.

---

## 10. PM2 Process Management

```bash
pm2 status
pm2 logs build-server-api
pm2 logs cloudflare-tunnel
pm2 restart build-server-api
pm2 save
```

---

## 11. Termux:Boot Configuration

`scripts/termux-setup.sh` creates `~/.termux/boot/start-build-server.sh`:
```bash
#!/data/data/com.termux/files/usr/bin/bash
termux-wake-lock || true
pm2 resurrect || true
```
Open the **Termux:Boot** app once after installing it from F-Droid so Android grants boot-receiver permission. Also set **Android Settings → Apps → Termux → Battery saver → No restrictions** and lock Termux in Recent Apps.

---

## 12. Deployment Workflow

1. User registers or logs in on the dashboard.
2. Enters an approved HTTPS GitHub repository URL and branch, and clicks **Auto-Detect** (or overrides build/start/output settings).
3. Adds optional encrypted environment variables and clicks **Deploy Project**.
4. Backend clones into `backend/workspaces/<projectId>`, installs dependencies, builds, allocates a unique port (`4100–4999`), starts the app, runs an HTTP health check, updates the reverse proxy and `cloudflared-config.yml`, and streams live progress via SSE.

---

## 13. Troubleshooting

- **Backend exits on startup with `JWT_SECRET` error**: Set a 32+ character random `JWT_SECRET` in `backend/.env`.
- **Deployment rejected with allowlist error**: Add the repository in **Admin Console** or set `ALLOWED_REPO_PREFIXES` in `backend/.env`.
- **Cloudflare tunnel fails to start**: Verify `CLOUDFLARE_TUNNEL_ID` matches the JSON file in `~/.cloudflared/<UUID>.json` and run `cloudflared tunnel --config <ABS_PATH>/backend/data/cloudflared-config.yml run redmi-build-server`.
- **MIUI kills Termux in background**: Confirm `termux-wake-lock` notification is active and battery optimization is disabled for Termux.

---

## 14. Security Limitations

- **Untrusted Code Execution**: Deployed repositories execute `install`, `build`, and `start` commands directly on the host Termux user environment. **An allowlist alone does not make arbitrary code execution safe.**
- **Prototype Scope**: This Redmi 9i + Termux prototype is intended only for administrator-approved repositories and trusted testers — **not** for untrusted multi-tenant public workloads.
- **Production Migration**: Before accepting arbitrary public repositories, migrate build and runtime workers into isolated Linux containers (e.g., rootless Docker/Podman with memory/CPU limits, read-only rootfs, and network egress controls) on a dedicated VPS.
