const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const store = require('./db/store');
const { assertNotRunningAsRoot } = require('./utils/security');
const { reverseProxyMiddleware, handleUpgrade, syncCloudflareTunnelConfig } = require('./proxy/reverseProxy');
const authRoutes = require('./routes/auth');
const projectRoutes = require('./routes/projects');
const deploymentRoutes = require('./routes/deployments');
const systemRoutes = require('./routes/system');

async function bootstrap() {
  config.validateRequiredConfig();
  assertNotRunningAsRoot();
  await store.init();
  syncCloudflareTunnelConfig();

  const app = express();
  app.set('trust proxy', 1);

  // Reverse proxy runs before API routes for subdomain/custom-domain/path routing
  app.use(reverseProxyMiddleware);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: config.frontendOrigin === '*' ? true : config.frontendOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication requests, please try again later.' },
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth', authLimiter, authRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/deployments', deploymentRoutes);
  app.use('/api', systemRoutes);

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'build-server-backend',
      host: config.host,
      port: config.port,
      node: process.version,
      timestamp: new Date().toISOString(),
    });
  });

  app.use((err, req, res, next) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  const server = app.listen(config.port, config.host, () => {
    console.log(`[Build Server] Listening on http://${config.host}:${config.port}`);
    console.log(`[Build Server] Public URL mode: ${config.publicUrlMode} (base domain: ${config.baseDomain})`);
  });

  server.on('upgrade', (req, socket, head) => {
    handleUpgrade(req, socket, head);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start Build Server backend:', err);
  process.exit(1);
});
