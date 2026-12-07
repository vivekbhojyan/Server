const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Server } = require('socket.io');
const { io: ioClient } = require('socket.io-client');

const config = require('../src/config');
const store = require('../src/db/store');
const { reverseProxyMiddleware, handleUpgrade } = require('../src/proxy/reverseProxy');
const { detectFrameworkFromFiles } = require('../src/engine/detector');

function makeTempDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-py-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function createSocketIoApp(appTag) {
  const app = express();
  app.get('/', (req, res) => res.send(`<html><body>${appTag}</body></html>`));
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: true, methods: ['GET', 'POST'] },
  });
  io.on('connection', (socket) => {
    socket.emit('welcome', { app: appTag });
    socket.on('chat', (msg) => {
      io.emit('chat', { app: appTag, msg });
    });
  });
  return { server, io };
}

test('Real Socket.IO: client JS MIME type, polling, websocket, reconnection, path & subdomain isolation', async () => {
  const appA = createSocketIoApp('app-a');
  const appB = createSocketIoApp('app-b');

  await new Promise((r) => appA.server.listen(0, '127.0.0.1', r));
  await new Promise((r) => appB.server.listen(0, '127.0.0.1', r));
  const portA = appA.server.address().port;
  const portB = appB.server.address().port;

  const prevProjects = store.state.projects;
  store.state.projects = [
    { id: 'id-a', name: 'Chat A', slug: 'chatapp-a', port: portA, status: 'live' },
    { id: 'id-b', name: 'Chat B', slug: 'chatapp-b', port: portB, status: 'live' },
  ];

  // Mount our actual reverseProxyMiddleware + handleUpgrade
  const proxyApp = express();
  proxyApp.use(reverseProxyMiddleware);
  proxyApp.use((req, res) => res.status(404).send('<html>404</html>'));
  const proxyServer = http.createServer(proxyApp);
  proxyServer.on('upgrade', handleUpgrade);
  await new Promise((r) => proxyServer.listen(0, '127.0.0.1', r));
  const proxyPort = proxyServer.address().port;

  try {
    // 1. /apps/chatapp-a/socket.io/socket.io.js returns 200 application/javascript
    const jsRes = await fetch(`http://127.0.0.1:${proxyPort}/apps/chatapp-a/socket.io/socket.io.js`);
    assert.equal(jsRes.status, 200);
    assert.ok((jsRes.headers.get('content-type') || '').includes('javascript'));
    const jsBody = await jsRes.text();
    assert.ok(jsBody.includes('io'));

    // 2. Root-relative /socket.io/socket.io.js with Referer /apps/chatapp-a/ returns 200 application/javascript
    const refJsRes = await fetch(`http://127.0.0.1:${proxyPort}/socket.io/socket.io.js`, {
      headers: { Referer: `http://127.0.0.1:${proxyPort}/apps/chatapp-a/` },
    });
    assert.equal(refJsRes.status, 200);
    assert.ok((refJsRes.headers.get('content-type') || '').includes('javascript'));

    // 3. Unresolved /socket.io/socket.io.js returns 404 application/javascript (never text/html)
    const missingJsRes = await fetch(`http://127.0.0.1:${proxyPort}/socket.io/socket.io.js`);
    assert.equal(missingJsRes.status, 404);
    assert.ok((missingJsRes.headers.get('content-type') || '').includes('javascript'));

    // 4. Polling transport + 2-client messaging via path-based /apps/chatapp-a/socket.io/
    const c1 = ioClient(`http://127.0.0.1:${proxyPort}`, {
      path: '/apps/chatapp-a/socket.io/',
      transports: ['polling'],
      forceNew: true,
    });
    const c2 = ioClient(`http://127.0.0.1:${proxyPort}`, {
      path: '/apps/chatapp-a/socket.io/',
      transports: ['polling'],
      forceNew: true,
    });

    await Promise.all([
      new Promise((resolve) => c1.on('connect', resolve)),
      new Promise((resolve) => c2.on('connect', resolve)),
    ]);

    const msgPromise = new Promise((resolve) => {
      c2.once('chat', (payload) => resolve(payload));
    });
    c1.emit('chat', 'hello-polling');
    const received = await msgPromise;
    assert.deepEqual(received, { app: 'app-a', msg: 'hello-polling' });
    c1.disconnect();
    c2.disconnect();

    // 5. WebSocket transport upgrade via /apps/chatapp-a/socket.io/ & isolation from chatapp-b
    const wsA = ioClient(`http://127.0.0.1:${proxyPort}`, {
      path: '/apps/chatapp-a/socket.io/',
      transports: ['websocket'],
      forceNew: true,
    });
    const wsB = ioClient(`http://127.0.0.1:${proxyPort}`, {
      path: '/apps/chatapp-b/socket.io/',
      transports: ['websocket'],
      forceNew: true,
    });

    const welcomeA = await new Promise((resolve) => wsA.once('welcome', resolve));
    const welcomeB = await new Promise((resolve) => wsB.once('welcome', resolve));
    assert.equal(welcomeA.app, 'app-a');
    assert.equal(welcomeB.app, 'app-b');

    // 6. Reconnection test
    wsA.disconnect();
    wsA.connect();
    const reconnectedWelcome = await new Promise((resolve) => wsA.once('welcome', resolve));
    assert.equal(reconnectedWelcome.app, 'app-a');

    wsA.disconnect();
    wsB.disconnect();

    // 7. Subdomain routing test (Host: chatapp-b.<baseDomain>) using http.get so custom Host header is sent
    const subRes = await new Promise((resolve, reject) => {
      const req = http.get(
        {
          hostname: '127.0.0.1',
          port: proxyPort,
          path: '/socket.io/socket.io.js',
          headers: { Host: `chatapp-b.${config.baseDomain}` },
        },
        (res) => {
          res.resume();
          resolve({ status: res.statusCode, contentType: res.headers['content-type'] || '' });
        }
      );
      req.on('error', reject);
    });
    assert.equal(subRes.status, 200);
    assert.ok(subRes.contentType.includes('javascript'));
  } finally {
    store.state.projects = prevProjects;
    appA.io.close();
    appB.io.close();
    appA.server.close();
    appB.server.close();
    proxyServer.close();
  }
});

test('Python detection: Pipfile.lock, nested src/app.py, .env.example, python-worker, and blank outputDirectory', () => {
  // Nested src/app.py + Pipfile.lock + .env.example
  const d1 = makeTempDir({
    'Pipfile.lock': '{}',
    'src/app.py': 'print("hello")',
    '.env.example': 'OPENAI_API_KEY=sk-xxx\nPORT=8000\n',
  });
  const r1 = detectFrameworkFromFiles(d1);
  assert.equal(r1.language, 'python');
  assert.equal(r1.framework, 'python');
  assert.equal(r1.packageManager, 'pipenv');
  assert.equal(r1.entryPoint, 'src/app.py');
  assert.equal(r1.outputDirectory, '');
  assert.deepEqual(r1.requiredEnvVars, ['OPENAI_API_KEY', 'PORT']);
  fs.rmSync(d1, { recursive: true, force: true });

  // Python worker (Celery)
  const d2 = makeTempDir({
    'requirements.txt': 'celery\nredis\n',
    'worker.py': 'from celery import Celery\n',
  });
  const r2 = detectFrameworkFromFiles(d2);
  assert.equal(r2.framework, 'python-worker');
  assert.equal(r2.requiresWorker, true);
  assert.ok(r2.startCommand.includes('celery'));
  fs.rmSync(d2, { recursive: true, force: true });

  // Missing requirements.txt & missing entrypoint produces explicit warnings
  const d3 = makeTempDir({ 'setup.py': 'from setuptools import setup\n' });
  const r3 = detectFrameworkFromFiles(d3);
  assert.equal(r3.language, 'python');
  assert.ok(r3.warnings.some((w) => w.includes('entrypoint')));
  fs.rmSync(d3, { recursive: true, force: true });
});
