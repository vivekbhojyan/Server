const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const store = require('../db/store');
const { requireAuth } = require('../middleware/auth');
const { detectFromGitHubRemote } = require('../engine/detector');
const { executeDeployment } = require('../engine/deployer');
const { runPreflightChecks } = require('../engine/preflight');
const processManager = require('../engine/processManager');
const sseHub = require('../engine/sseHub');
const { encryptSecret, decryptSecret } = require('../utils/crypto');
const {
  validateGitHubRepoUrl,
  validateBranch,
  toProjectSlug,
  validateCommand,
  validateEnvKey,
  isRepoAllowed,
} = require('../utils/security');

const router = express.Router();
router.use(requireAuth);

function canAccessProject(user, project) {
  return user.role === 'admin' || project.userId === user.id;
}

// Preflight checks before deployment
router.post('/preflight', async (req, res) => {
  try {
    const body = req.body || {};
    const result = await runPreflightChecks({
      repoUrl: body.repoUrl,
      branch: body.branch || 'main',
      installCommand: body.installCommand || '',
      buildCommand: body.buildCommand || '',
      startCommand: body.startCommand || '',
      requestedPort: body.port ? Number(body.port) : null,
      githubToken: body.githubToken || '',
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Auto-detect framework from GitHub repo URL + branch
router.post('/detect', async (req, res) => {
  try {
    const { repoUrl, branch = 'main', githubToken = '', rootDirectory = '.' } = req.body || {};
    const repoCheck = validateGitHubRepoUrl(repoUrl);
    if (!repoCheck.valid) {
      return res.status(400).json({ error: repoCheck.error });
    }
    const branchCheck = validateBranch(branch);
    if (!branchCheck.valid) {
      return res.status(400).json({ error: branchCheck.error });
    }
    const detected = await detectFromGitHubRemote(
      repoCheck.owner,
      repoCheck.repo,
      branchCheck.branch,
      githubToken,
      rootDirectory
    );
    res.json({
      ...detected,
      suggestedName: repoCheck.repo,
      normalizedRepoUrl: repoCheck.displayUrl,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List user's projects
router.get('/', (req, res) => {
  const projects = store.listProjectsByUser(req.user.id).map((p) => ({
    ...p,
    process: processManager.getProcessInfo(p.id),
  }));
  res.json({ projects });
});

// Create project (and optionally trigger immediate deploy)
router.post('/', async (req, res) => {
  try {
    const body = req.body || {};
    const repoCheck = validateGitHubRepoUrl(body.repoUrl);
    if (!repoCheck.valid) return res.status(400).json({ error: repoCheck.error });

    const branchCheck = validateBranch(body.branch || 'main');
    if (!branchCheck.valid) return res.status(400).json({ error: branchCheck.error });

    if (!isRepoAllowed(repoCheck.normalizedUrl, store.listApprovedRepos())) {
      return res.status(403).json({
        error: 'Repository is not in the administrator-approved allowlist for this prototype.',
      });
    }

    for (const [label, cmd] of [
      ['Install command', body.installCommand],
      ['Build command', body.buildCommand],
      ['Start command', body.startCommand],
    ]) {
      const check = validateCommand(cmd, label);
      if (!check.valid) return res.status(400).json({ error: check.error });
    }

    const projectName = String(body.name || repoCheck.repo).trim();
    let slug = toProjectSlug(projectName);
    if (store.findProjectBySlug(slug)) {
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const projectId = crypto.randomUUID();
    const project = {
      id: projectId,
      userId: req.user.id,
      name: projectName,
      slug,
      repoUrl: repoCheck.displayUrl,
      branch: branchCheck.branch,
      rootDirectory: String(body.rootDirectory || '.').trim() || '.',
      framework: String(body.framework || 'auto').trim(),
      nodeVersion: String(body.nodeVersion || '20.x').trim(),
      pythonVersion: String(body.pythonVersion || '3.11').trim(),
      packageManager: String(body.packageManager || '').trim(),
      installCommand: body.installCommand !== undefined ? String(body.installCommand).trim() : null,
      buildCommand: body.buildCommand !== undefined ? String(body.buildCommand).trim() : null,
      outputDirectory: String(body.outputDirectory || '').trim(),
      startCommand: body.startCommand !== undefined ? String(body.startCommand).trim() : null,
      requestedPort: body.port ? parseInt(body.port, 10) : null,
      port: null,
      environment: String(body.environment || 'production').trim(),
      customDomain: String(body.customDomain || '').trim().toLowerCase(),
      healthCheckPath: String(body.healthCheckPath || '/').trim() || '/',
      restartPolicy: String(body.restartPolicy || 'on-failure').trim(),
      services: Array.isArray(body.services) ? body.services : [],
      status: 'created',
      publicUrl: '',
      lastDeploymentId: null,
      liveDeploymentId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    store.saveProject(project);

    if (body.githubToken && String(body.githubToken).trim()) {
      store.saveEnvVar({
        id: crypto.randomUUID(),
        projectId,
        key: 'GITHUB_TOKEN',
        encryptedValue: encryptSecret(String(body.githubToken).trim()),
        environment: project.environment,
        updatedAt: new Date().toISOString(),
      });
    }

    // Save initial env vars if provided
    if (Array.isArray(body.envVars)) {
      for (const item of body.envVars) {
        if (!item || !item.key) continue;
        const key = String(item.key).trim();
        if (!validateEnvKey(key)) {
          return res.status(400).json({ error: `Invalid environment variable key: "${key}"` });
        }
        store.saveEnvVar({
          id: crypto.randomUUID(),
          projectId,
          key,
          encryptedValue: encryptSecret(String(item.value || '')),
          environment: project.environment,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    store.addAuditLog(req.user.id, 'project.create', { projectId, slug, repoUrl: project.repoUrl });

    let deployment = null;
    if (body.deployNow !== false) {
      deployment = await executeDeployment(projectId, req.user.id, req);
    }

    res.status(201).json({ project, deployment });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single project + deployment history
router.get('/:id', (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  const deployments = store.listDeploymentsByProject(project.id);
  res.json({
    project: {
      ...project,
      process: processManager.getProcessInfo(project.id),
    },
    deployments,
  });
});

// Update project config / custom domain
router.patch('/:id', (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  const updates = req.body || {};
  const allowedFields = [
    'name',
    'branch',
    'rootDirectory',
    'framework',
    'nodeVersion',
    'pythonVersion',
    'packageManager',
    'installCommand',
    'buildCommand',
    'outputDirectory',
    'startCommand',
    'healthCheckPath',
    'environment',
    'customDomain',
  ];

  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      project[field] = typeof updates[field] === 'string' ? updates[field].trim() : updates[field];
    }
  }

  store.saveProject(project);
  store.addAuditLog(req.user.id, 'project.update', { projectId: project.id });
  res.json({ project });
});

// Delete project
router.delete('/:id', async (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  await processManager.stopProject(project.id, project.slug);
  const workspaceDir = path.join(config.paths.workspaces, project.id);
  if (fs.existsSync(workspaceDir)) {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  }
  store.deleteProject(project.id);
  store.addAuditLog(req.user.id, 'project.delete', { projectId: project.id, slug: project.slug });
  res.json({ deleted: true });
});

// Trigger deployment / redeploy
router.post('/:id/deploy', async (req, res) => {
  try {
    const project = store.findProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found.' });
    if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

    const deployment = await executeDeployment(project.id, req.user.id, req);
    store.addAuditLog(req.user.id, 'project.deploy', { projectId: project.id, deploymentId: deployment.id });
    res.status(202).json({ deployment });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

// Stop running app
router.post('/:id/stop', async (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  await processManager.stopProject(project.id, project.slug);
  project.status = 'stopped';
  store.saveProject(project);
  res.json({ project });
});

// Restart running app without rebuilding
router.post('/:id/restart', async (req, res) => {
  try {
    const project = store.findProjectById(req.params.id);
    if (!project) return res.status(404).json({ error: 'Project not found.' });
    if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

    const workspaceDir = path.join(config.paths.workspaces, project.id);
    if (!fs.existsSync(workspaceDir)) {
      return res.status(400).json({ error: 'Project workspace not found. Trigger a full deploy first.' });
    }
    const workDir = path.resolve(workspaceDir, project.rootDirectory || '.');
    const outputDir = path.resolve(workDir, project.outputDirectory || '.');
    const port = project.port || 4100;
    const rawEnv = store.listEnvVarsByProject(project.id);
    const envVarsObj = {};
    const secretValues = [];
    for (const rec of rawEnv) {
      const val = decryptSecret(rec.encryptedValue);
      envVarsObj[rec.key] = val;
      if (val) secretValues.push(val);
    }
    await processManager.startProject({ project, workDir, outputDir, port, envVarsObj, secretValues });
    const healthy = await processManager.waitForHealth(port, 15000, project.healthCheckPath || '/');
    project.status = healthy ? 'live' : 'failed';
    store.saveProject(project);
    res.json({ project, healthy });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Environment Variables Manager
router.get('/:id/env', (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  const reveal = req.query.reveal === 'true';
  const vars = store.listEnvVarsByProject(project.id).map((v) => ({
    id: v.id,
    key: v.key,
    environment: v.environment,
    updatedAt: v.updatedAt,
    value: reveal ? decryptSecret(v.encryptedValue) : '••••••••',
    masked: !reveal,
  }));
  res.json({ envVars: vars });
});

router.put('/:id/env', (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  const { key, value, environment = 'production' } = req.body || {};
  const cleanKey = String(key || '').trim();
  if (!validateEnvKey(cleanKey)) {
    return res.status(400).json({ error: 'Key must match ^[A-Z_][A-Z0-9_]*$' });
  }

  const saved = store.saveEnvVar({
    id: crypto.randomUUID(),
    projectId: project.id,
    key: cleanKey,
    encryptedValue: encryptSecret(String(value || '')),
    environment,
    updatedAt: new Date().toISOString(),
  });
  store.addAuditLog(req.user.id, 'env.upsert', { projectId: project.id, key: cleanKey });
  res.json({
    envVar: {
      id: saved.id,
      key: saved.key,
      environment: saved.environment,
      updatedAt: saved.updatedAt,
      value: '••••••••',
      masked: true,
    },
  });
});

router.delete('/:id/env/:envId', (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  store.deleteEnvVar(req.params.envId);
  res.json({ deleted: true });
});

// Runtime Logs
router.get('/:id/logs', (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  const lines = processManager.readRuntimeLogs(project.id, 300);
  res.json({ lines });
});

router.get('/:id/logs/stream', (req, res) => {
  const project = store.findProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found.' });
  if (!canAccessProject(req.user, project)) return res.status(403).json({ error: 'Access denied.' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(`event: init\ndata: ${JSON.stringify({ lines: processManager.readRuntimeLogs(project.id, 100) })}\n\n`);
  sseHub.subscribeProjectLogs(project.id, res);
});

module.exports = router;
