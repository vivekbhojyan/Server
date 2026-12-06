#!/data/data/com.termux/files/usr/bin/bash
# Build Server — One-Time Redmi 9i Termux Setup Script
# Run this once on your Redmi 9i in Termux (do NOT run as root).

set -e

echo "=== [1/6] Updating Termux packages ==="
pkg update -y && pkg upgrade -y

echo "=== [2/6] Installing Node.js LTS, Git, and Cloudflared ==="
pkg install -y nodejs-lts git cloudflared

echo "=== [3/6] Installing PM2 process manager globally ==="
npm install -g pm2

echo "=== [4/6] Installing Build Server backend dependencies ==="
cd "$(dirname "$0")/../backend"
npm install --production

if [ ! -f .env ]; then
  cp .env.example .env
  RANDOM_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  sed -i "s/change-this-to-a-long-random-secret-in-production/$RANDOM_SECRET/" .env
  echo "Generated .env with a fresh JWT_SECRET."
fi

echo "=== [5/6] Acquiring Termux Wake Lock (keeps CPU active while screen is off) ==="
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock
fi

echo "=== [6/6] Starting Build Server backend with PM2 ==="
pm2 start src/index.js --name build-server-api
pm2 save

echo ""
echo "Setup complete! Backend is bound to http://127.0.0.1:3001"
echo "Next: Authenticate Cloudflare Named Tunnel once:"
echo "  cloudflared tunnel login"
echo "  cloudflared tunnel create redmi-build-server"
echo "  cloudflared tunnel route dns redmi-build-server api.yourdomain.com"
echo "  cloudflared tunnel run --config ../backend/data/cloudflared-config.yml redmi-build-server"
