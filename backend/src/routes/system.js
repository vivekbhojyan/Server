const express = require('express');
const os = require('os');
const crypto = require('crypto');
const config = require('../config');
const store = require('../db/store');
const processManager = require('../engine/processManager');
const { getDirectorySizeMb } = require('../engine/deployer');
const { syncCloudflareTunnelConfig, validateTunnelSetup } = require('../proxy/reverseProxy');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { validateGitHubRepoUrl } = require('../utils/security');

const router = express.Router();

// Resource monitoring (authenticated users)
router.get('/system/metrics', requireAuth, async (req, res) => {
  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
  const usedMemMb = totalMemMb - freeMemMb;
  const workspaceMb = Number(getDirectorySizeMb(config.paths.workspaces).toFixed(2));
  const pm2Available = await processManager.checkPm2Available();

  res.json({
    device: {
      hostname: os.hostname(),
      platform: `${os.platform()} (${os.arch()})`,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(os.uptime()),
      loadAvg: os.loadavg(),
      cpus: os.cpus().length,
      memory: {
        totalMb: totalMemMb,
        usedMb: usedMemMb,
        freeMb: freeMemMb,
        percentUsed: Math.round((usedMemMb / totalMemMb) * 100),
      },
      storage: {
        workspacesMb: workspaceMb,
        quotaPerProjectMb: config.maxWorkspaceMb,
      },
    },
    runtime: {
      runningApps: processManager.listRunningCount(),
      totalProjects: store.listAllProjects().length,
      pm2Available,
      portRange: `${config.portRangeStart}-${config.portRangeEnd}`,
      publicUrlMode: config.publicUrlMode,
      baseDomain: config.baseDomain,
      cloudflareTunnelName: config.cloudflareTunnelName,
    },
    database: store.getSyncStatus(),
    tunnelConfigYaml: syncCloudflareTunnelConfig(),
    tunnelStatus: validateTunnelSetup(),
  });
});

// Admin Dashboard APIs
router.get('/admin/overview', requireAuth, requireAdmin, (req, res) => {
  res.json({
    users: store.listUsers(),
    projects: store.listAllProjects().map((p) => ({
      ...p,
      process: processManager.getProcessInfo(p.id),
    })),
    approvedRepos: store.listApprovedRepos(),
    auditLogs: store.listAuditLogs(100),
    prototypeRestrictRepos: config.prototypeRestrictRepos,
    database: store.getSyncStatus(),
  });
});

router.post('/admin/approved-repos', requireAuth, requireAdmin, (req, res) => {
  const { repoUrl, note = '' } = req.body || {};
  const check = validateGitHubRepoUrl(repoUrl);
  if (!check.valid) {
    return res.status(400).json({ error: check.error });
  }
  const entry = store.addApprovedRepo({
    id: crypto.randomUUID(),
    repoUrl: check.displayUrl,
    note: String(note).trim(),
    addedBy: req.user.email,
    createdAt: new Date().toISOString(),
  });
  store.addAuditLog(req.user.id, 'admin.approve_repo', { repoUrl: entry.repoUrl });
  res.status(201).json({ approvedRepo: entry });
});

router.delete('/admin/approved-repos/:id', requireAuth, requireAdmin, (req, res) => {
  store.removeApprovedRepo(req.params.id);
  res.json({ deleted: true });
});

router.post('/admin/sync-db', requireAuth, requireAdmin, async (req, res) => {
  const result = await store.flushSyncQueue();
  res.json({ result, status: store.getSyncStatus() });
});

module.exports = router;
