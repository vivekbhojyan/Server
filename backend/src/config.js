const path = require('path');
const fs = require('fs');
const os = require('os');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const WORKSPACES_DIR = path.join(ROOT_DIR, 'workspaces');
const LOGS_DIR = path.join(ROOT_DIR, 'logs');

for (const dir of [DATA_DIR, WORKSPACES_DIR, LOGS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const PLACEHOLDER_SECRETS = new Set([
  '',
  'change-this-to-a-long-random-secret-in-production',
  'replace-with-a-64-char-random-hex-secret',
  'dev-build-server-secret-change-me-in-prod-32chars',
]);

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  host: process.env.HOST || '127.0.0.1',
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || '',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@example.com',
  adminInitialPassword: process.env.ADMIN_INITIAL_PASSWORD || '',
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL || '',
  baseDomain: process.env.BASE_DOMAIN || 'apps.example.com',
  publicUrlMode: process.env.PUBLIC_URL_MODE || 'path',
  cloudflareTunnelName: process.env.CLOUDFLARE_TUNNEL_NAME || 'redmi-build-server',
  cloudflareTunnelId: process.env.CLOUDFLARE_TUNNEL_ID || '',
  cloudflareCredentialsFile: process.env.CLOUDFLARE_CREDENTIALS_FILE || '',
  // Restricted by default unless explicitly disabled
  prototypeRestrictRepos: process.env.PROTOTYPE_RESTRICT_REPOS !== 'false',
  allowedRepoPrefixes: (process.env.ALLOWED_REPO_PREFIXES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  maxConcurrentBuilds: parseInt(process.env.MAX_CONCURRENT_BUILDS || '1', 10),
  cloneTimeoutMs: parseInt(process.env.CLONE_TIMEOUT_MS || '120000', 10),
  installTimeoutMs: parseInt(process.env.INSTALL_TIMEOUT_MS || '300000', 10),
  buildTimeoutMs: parseInt(process.env.BUILD_TIMEOUT_MS || '300000', 10),
  startTimeoutMs: parseInt(process.env.START_TIMEOUT_MS || '30000', 10),
  maxWorkspaceMb: parseInt(process.env.MAX_WORKSPACE_MB || '512', 10),
  minFreeDiskMb: parseInt(process.env.MIN_FREE_DISK_MB || '150', 10),
  minFreeMemMb: parseInt(process.env.MIN_FREE_MEM_MB || '60', 10),
  restartPolicy: process.env.RESTART_POLICY || 'on-failure',
  maxRestarts: parseInt(process.env.MAX_RESTARTS || '3', 10),
  portRangeStart: parseInt(process.env.PORT_RANGE_START || '4100', 10),
  portRangeEnd: parseInt(process.env.PORT_RANGE_END || '4999', 10),
  usePm2: process.env.USE_PM2 || 'auto',
  paths: {
    root: ROOT_DIR,
    data: DATA_DIR,
    workspaces: WORKSPACES_DIR,
    logs: LOGS_DIR,
    cloudflaredDir: path.join(os.homedir(), '.cloudflared'),
  },
};

function validateRequiredConfig() {
  const errors = [];
  if (!config.jwtSecret || PLACEHOLDER_SECRETS.has(config.jwtSecret) || config.jwtSecret.length < 32) {
    if (config.nodeEnv === 'production') {
      errors.push('JWT_SECRET must be set to a secure random string (>= 32 chars) in production.');
    } else {
      console.warn('[CONFIG WARNING] JWT_SECRET is missing, short, or using a placeholder. Set a strong secret in backend/.env.');
      if (!config.jwtSecret) {
        config.jwtSecret = 'dev-only-ephemeral-secret-do-not-use-in-production';
      }
    }
  }
  if (Number.isNaN(config.port) || config.port < 1 || config.port > 65535) {
    errors.push('PORT must be a valid TCP port (1-65535).');
  }
  if (config.portRangeStart >= config.portRangeEnd) {
    errors.push('PORT_RANGE_START must be less than PORT_RANGE_END.');
  }
  if (errors.length > 0) {
    throw new Error(`Configuration validation failed:\n- ${errors.join('\n- ')}`);
  }
}

config.validateRequiredConfig = validateRequiredConfig;

module.exports = config;
