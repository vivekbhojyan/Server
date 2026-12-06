const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const WORKSPACES_DIR = path.join(ROOT_DIR, 'workspaces');
const LOGS_DIR = path.join(ROOT_DIR, 'logs');

for (const dir of [DATA_DIR, WORKSPACES_DIR, LOGS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

module.exports = {
  port: parseInt(process.env.PORT || '3001', 10),
  host: process.env.HOST || '127.0.0.1',
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'dev-build-server-secret-change-me-in-prod-32chars',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@buildserver.local',
  frontendOrigin: process.env.FRONTEND_ORIGIN || '*',
  databaseUrl: process.env.DATABASE_URL || '',
  baseDomain: process.env.BASE_DOMAIN || 'apps.example.com',
  publicUrlMode: process.env.PUBLIC_URL_MODE || 'path',
  cloudflareTunnelName: process.env.CLOUDFLARE_TUNNEL_NAME || 'redmi-build-server',
  cloudflareTunnelId: process.env.CLOUDFLARE_TUNNEL_ID || '',
  prototypeRestrictRepos: process.env.PROTOTYPE_RESTRICT_REPOS === 'true',
  allowedRepoPrefixes: (process.env.ALLOWED_REPO_PREFIXES || 'https://github.com/')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  maxConcurrentBuilds: parseInt(process.env.MAX_CONCURRENT_BUILDS || '1', 10),
  buildTimeoutMs: parseInt(process.env.BUILD_TIMEOUT_MS || '300000', 10),
  maxWorkspaceMb: parseInt(process.env.MAX_WORKSPACE_MB || '512', 10),
  portRangeStart: parseInt(process.env.PORT_RANGE_START || '4100', 10),
  portRangeEnd: parseInt(process.env.PORT_RANGE_END || '4999', 10),
  usePm2: process.env.USE_PM2 || 'auto',
  paths: {
    root: ROOT_DIR,
    data: DATA_DIR,
    workspaces: WORKSPACES_DIR,
    logs: LOGS_DIR,
  },
};
