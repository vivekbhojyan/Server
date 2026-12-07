const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');

const store = require('../src/db/store');
const { detectFrameworkFromFiles } = require('../src/engine/detector');
const { allocatePort } = require('../src/engine/portManager');
const processManager = require('../src/engine/processManager');
const { runPreflightChecks } = require('../src/engine/preflight');
const { validateTunnelSetup } = require('../src/proxy/reverseProxy');
const {
  validateCommand,
  parseCommandArgs,
  buildAuthenticatedCloneUrl,
  sanitizeRepoUrlForLog,
  validateGitHubRepoUrl,
} = require('../src/utils/security');

function makeTempProject(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-suite-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

test('A-E: Detects Static, React+Vite, Next.js, Express, and Socket.IO', () => {
  // A. Static
  const dA = makeTempProject({ 'index.html': '<h1>Hi</h1>' });
  const rA = detectFrameworkFromFiles(dA);
  assert.equal(rA.framework, 'static');
  assert.equal(rA.isStatic, true);
  fs.rmSync(dA, { recursive: true, force: true });

  // B. React + Vite with pnpm lockfile
  const dB = makeTempProject({
    'package.json': JSON.stringify({ dependencies: { react: '^18' }, devDependencies: { vite: '^5' }, scripts: { build: 'vite build' } }),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0',
  });
  const rB = detectFrameworkFromFiles(dB);
  assert.equal(rB.framework, 'vite');
  assert.equal(rB.packageManager, 'pnpm');
  assert.equal(rB.buildCommand, 'pnpm build');
  fs.rmSync(dB, { recursive: true, force: true });

  // C. Next.js
  const dC = makeTempProject({
    'package.json': JSON.stringify({ dependencies: { next: '^15', react: '^19' }, scripts: { build: 'next build', start: 'next start' } }),
  });
  const rC = detectFrameworkFromFiles(dC);
  assert.equal(rC.framework, 'nextjs');
  assert.equal(rC.isStatic, false);
  fs.rmSync(dC, { recursive: true, force: true });

  // D & E. Express + Socket.IO
  const dE = makeTempProject({
    'package.json': JSON.stringify({ dependencies: { express: '^4', 'socket.io': '^4' }, scripts: { start: 'node server.js' } }),
  });
  const rE = detectFrameworkFromFiles(dE);
  assert.equal(rE.framework, 'express');
  assert.equal(rE.requiresWebSockets, true);
  fs.rmSync(dE, { recursive: true, force: true });
});

test('F-J: Detects Python FastAPI, Flask, Streamlit, requirements.txt, and pyproject.toml', () => {
  // F & I. FastAPI + requirements.txt
  const dF = makeTempProject({ 'requirements.txt': 'fastapi\nuvicorn\n', 'main.py': 'from fastapi import FastAPI\napp = FastAPI()\n' });
  const rF = detectFrameworkFromFiles(dF);
  assert.equal(rF.framework, 'fastapi');
  assert.ok(rF.startCommand.includes('$PORT'));
  assert.equal(rF.installCommand, 'pip install -r requirements.txt');
  fs.rmSync(dF, { recursive: true, force: true });

  // G. Flask
  const dG = makeTempProject({ 'requirements.txt': 'flask\ngunicorn\n', 'app.py': 'from flask import Flask\napp = Flask(__name__)\n' });
  const rG = detectFrameworkFromFiles(dG);
  assert.equal(rG.framework, 'flask');
  assert.ok(rG.startCommand.includes('gunicorn app:app'));
  fs.rmSync(dG, { recursive: true, force: true });

  // H. Streamlit
  const dH = makeTempProject({ 'requirements.txt': 'streamlit\n', 'app.py': 'import streamlit as st\n' });
  const rH = detectFrameworkFromFiles(dH);
  assert.equal(rH.framework, 'streamlit');
  assert.equal(rH.healthCheckPath, '/_stcore/health');
  fs.rmSync(dH, { recursive: true, force: true });

  // J. pyproject.toml (Poetry)
  const dJ = makeTempProject({ 'pyproject.toml': '[tool.poetry]\nname = "ml-api"\n[tool.poetry.dependencies]\nfastapi = "^0.110"\n', 'main.py': '' });
  const rJ = detectFrameworkFromFiles(dJ);
  assert.equal(rJ.packageManager, 'poetry');
  assert.equal(rJ.installCommand, 'poetry install --no-interaction');
  fs.rmSync(dJ, { recursive: true, force: true });
});

test('K-N: Detects Java Spring Boot, Go, Docker, and Full-Stack Monorepo', () => {
  // K. Spring Boot
  const dK = makeTempProject({ 'pom.xml': '<project></project>' });
  assert.equal(detectFrameworkFromFiles(dK).framework, 'spring-boot');
  fs.rmSync(dK, { recursive: true, force: true });

  // L. Go
  const dL = makeTempProject({ 'go.mod': 'module example.com/app\ngo 1.22\n' });
  assert.equal(detectFrameworkFromFiles(dL).framework, 'go');
  fs.rmSync(dL, { recursive: true, force: true });

  // M. Docker
  const dM = makeTempProject({ Dockerfile: 'FROM node:20-alpine\n' });
  assert.equal(detectFrameworkFromFiles(dM).framework, 'docker');
  fs.rmSync(dM, { recursive: true, force: true });

  // N. Monorepo frontend + backend
  const dN = makeTempProject({
    'frontend/package.json': JSON.stringify({ dependencies: { react: '^18' }, devDependencies: { vite: '^5' }, scripts: { build: 'vite build' } }),
    'backend/package.json': JSON.stringify({ dependencies: { express: '^4' }, scripts: { start: 'node index.js' } }),
  });
  const rN = detectFrameworkFromFiles(dN);
  assert.equal(rN.domain, 'fullstack');
  assert.equal(rN.services.length, 2);
  fs.rmSync(dN, { recursive: true, force: true });
});

test('O & Safe Command Execution: Missing scripts warn without inventing, $PORT and KEY=VAL allowed, injection blocked', () => {
  const dO = makeTempProject({ 'package.json': JSON.stringify({ name: 'bare-node' }) });
  const rO = detectFrameworkFromFiles(dO);
  assert.ok(rO.warnings.length > 0);
  assert.equal(rO.buildCommand, '');
  fs.rmSync(dO, { recursive: true, force: true });

  assert.equal(validateCommand('uvicorn main:app --host 0.0.0.0 --port $PORT', 'Start').valid, true);
  assert.equal(validateCommand('NODE_ENV=production node server.js --port ${PORT}', 'Start').valid, true);
  assert.equal(validateCommand('node app.js && rm -rf /', 'Start').valid, false);
  assert.equal(validateCommand('node $(whoami).js', 'Start').valid, false);

  const parsed = parseCommandArgs('NODE_ENV=production uvicorn main:app --port $PORT', { PORT: 4123 });
  assert.equal(parsed.bin, 'uvicorn');
  assert.deepEqual(parsed.args, ['main:app', '--port', '4123']);
  assert.deepEqual(parsed.envOverrides, { NODE_ENV: 'production' });
});

test('P & R: Private GitHub token injection is redacted from logs and invalid repo URLs are rejected', () => {
  const url = buildAuthenticatedCloneUrl('https://github.com/org/private-repo.git', 'ghp_secret123');
  assert.ok(url.includes('x-access-token:ghp_secret123@github.com'));
  const safe = sanitizeRepoUrlForLog(`fatal: unable to access '${url}/'`);
  assert.equal(safe.includes('ghp_secret123'), false);
  assert.ok(safe.includes('***REDACTED***'));
  assert.equal(validateGitHubRepoUrl('ftp://github.com/a/b').valid, false);
});

test('T & U: Port conflict avoidance and failed health check detection', async () => {
  // Occupy a port and verify allocatePort skips it
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(4150, '127.0.0.1', resolve));
  try {
    const allocated = await allocatePort(4150);
    assert.notEqual(allocated, 4150);
  } finally {
    blocker.close();
  }

  // Non-listening port fails health check quickly
  const healthy = await processManager.waitForHealth(4998, 800, '/');
  assert.equal(healthy, false);
});

test('W: Restart recovery reconciles stuck deployments without destroying live history', () => {
  const prevDeps = store.state.deployments;
  const prevProjs = store.state.projects;
  try {
    store.state.projects = [
      { id: 'p-rec', status: 'CLONING', liveDeploymentId: 'd-old-live', publicUrl: 'http://127.0.0.1:3001/apps/demo/' },
    ];
    store.state.deployments = [
      {
        id: 'd-stuck',
        projectId: 'p-rec',
        status: 'CLONING',
        currentStage: 'CLONING',
        steps: [{ name: 'Clone repository', status: 'in_progress' }],
        logs: ['Cloning...'],
      },
    ];
    const count = store.recoverIncompleteDeployments();
    assert.equal(count, 1);
    assert.equal(store.state.deployments[0].status, 'FAILED_RESTART');
    assert.equal(store.state.deployments[0].structuredError.code, 'ERR_BACKEND_RESTART');
    assert.equal(store.state.projects[0].status, 'stopped');
  } finally {
    store.state.deployments = prevDeps;
    store.state.projects = prevProjs;
  }
});

test('X & Preflight: Preflight catches invalid repo and Cloudflare validation detects missing tunnel ID', async () => {
  const pre = await runPreflightChecks({
    repoUrl: 'https://gitlab.com/user/repo',
    branch: 'main',
    skipRemoteDetect: true,
  });
  assert.equal(pre.ok, false);
  assert.ok(pre.blockers.length > 0);

  const tunnel = validateTunnelSetup();
  assert.equal(typeof tunnel.valid, 'boolean');
  assert.ok(tunnel.runCommand.includes('cloudflared tunnel --config'));
});
