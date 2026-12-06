#!/data/data/com.termux/files/usr/bin/bash
# Build Server — Redmi 9i Termux Setup & Boot Configuration Script
# Run as a regular Termux user (NEVER as root).

set -euo pipefail

if [ "$(id -u)" -eq 0 ]; then
  echo "ERROR: Do not run this script as root." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$REPO_ROOT/backend"
TUNNEL_CONFIG="$BACKEND_DIR/data/cloudflared-config.yml"

echo "=== [1/7] Updating Termux packages ==="
pkg update -y && pkg upgrade -y

echo "=== [2/7] Installing Node.js LTS, Git, and Cloudflared ==="
pkg install -y nodejs-lts git cloudflared

echo "=== [3/7] Installing PM2 process manager globally ==="
npm install -g pm2

echo "=== [4/7] Installing Build Server backend dependencies ==="
cd "$BACKEND_DIR"
if [ -f package-lock.json ]; then
  npm ci --omit=dev
else
  npm install --omit=dev
fi

echo "=== [5/7] Checking backend/.env ==="
if [ ! -f "$BACKEND_DIR/.env" ]; then
  cp "$BACKEND_DIR/.env.example" "$BACKEND_DIR/.env"
  RANDOM_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  sed -i "s/replace-with-a-64-char-random-hex-secret/$RANDOM_SECRET/" "$BACKEND_DIR/.env"
  echo "Created backend/.env with a generated JWT_SECRET."
  echo "IMPORTANT: Edit backend/.env to set ADMIN_INITIAL_PASSWORD, FRONTEND_ORIGIN, BASE_DOMAIN, and CLOUDFLARE_TUNNEL_ID."
else
  echo "Existing backend/.env found — preserving it without overwriting."
fi

echo "=== [6/7] Acquiring Termux Wake Lock ==="
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock
fi

echo "=== [7/7] Starting Build Server backend & configuring Termux:Boot ==="
pm2 delete build-server-api >/dev/null 2>&1 || true
pm2 start "$BACKEND_DIR/src/index.js" --name build-server-api --cwd "$BACKEND_DIR"

# Configure Termux:Boot auto-start on Android reboot
BOOT_DIR="$HOME/.termux/boot"
mkdir -p "$BOOT_DIR"
cat > "$BOOT_DIR/start-build-server.sh" << 'EOF'
#!/data/data/com.termux/files/usr/bin/bash
termux-wake-lock || true
pm2 resurrect || true
EOF
chmod +x "$BOOT_DIR/start-build-server.sh"

pm2 save

echo ""
echo "Backend started on http://127.0.0.1:3001"
echo "To start your Named Cloudflare Tunnel (after 'cloudflared tunnel login' and 'cloudflared tunnel create'):"
echo "  1. Verify CLOUDFLARE_TUNNEL_ID is set in $BACKEND_DIR/.env and credentials JSON exists at $HOME/.cloudflared/<TUNNEL_ID>.json"
echo "  2. Restart backend to refresh $TUNNEL_CONFIG: pm2 restart build-server-api"
echo "  3. Start tunnel with PM2:"
echo "     pm2 start cloudflared --name cloudflare-tunnel -- tunnel --config $TUNNEL_CONFIG run redmi-build-server"
echo "  4. Save PM2 process list for Termux:Boot:"
echo "     pm2 save"
