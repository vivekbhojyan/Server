const fs = require('fs');
const os = require('os');
const config = require('../config');
const store = require('../db/store');
const { getAvailableRuntimes, detectFromGitHubRemote } = require('./detector');
const { allocatePort } = require('./portManager');
const {
  validateGitHubRepoUrl,
  validateBranch,
  validateCommand,
  isRepoAllowed,
} = require('../utils/security');

function getFreeDiskMb(targetPath) {
  try {
    if (typeof fs.statfsSync === 'function') {
      const stats = fs.statfsSync(targetPath);
      return Math.round((Number(stats.bavail) * Number(stats.bsize)) / (1024 * 1024));
    }
  } catch {
    // ignore on platforms without statfsSync
  }
  return null;
}

async function runPreflightChecks({
  repoUrl,
  branch = 'main',
  installCommand = '',
  buildCommand = '',
  startCommand = '',
  requestedPort = null,
  projectId = null,
  githubToken = '',
  skipRemoteDetect = false,
}) {
  const checks = [];
  const blockers = [];
  const warnings = [];

  // 1. Git binary
  const runtimes = getAvailableRuntimes();
  if (runtimes.git) {
    checks.push({ name: 'Git binary', status: 'pass', detail: 'git is available' });
  } else {
    const msg = 'git executable is not installed or not in PATH.';
    checks.push({ name: 'Git binary', status: 'fail', detail: msg });
    blockers.push(msg);
  }

  // 2. Repository URL & allowlist
  const repoCheck = validateGitHubRepoUrl(repoUrl);
  if (!repoCheck.valid) {
    checks.push({ name: 'Repository URL', status: 'fail', detail: repoCheck.error });
    blockers.push(repoCheck.error);
  } else if (!isRepoAllowed(repoCheck.normalizedUrl, store.listApprovedRepos())) {
    const msg = 'Repository is not in the administrator-approved allowlist.';
    checks.push({ name: 'Repository allowlist', status: 'fail', detail: msg });
    blockers.push(msg);
  } else {
    checks.push({ name: 'Repository URL', status: 'pass', detail: repoCheck.displayUrl });
  }

  // 3. Branch
  const branchCheck = validateBranch(branch);
  if (!branchCheck.valid) {
    checks.push({ name: 'Git branch', status: 'fail', detail: branchCheck.error });
    blockers.push(branchCheck.error);
  } else {
    checks.push({ name: 'Git branch', status: 'pass', detail: branchCheck.branch });
  }

  // 4. Command validation
  for (const [label, cmd] of [
    ['Install command', installCommand],
    ['Build command', buildCommand],
    ['Start command', startCommand],
  ]) {
    const c = validateCommand(cmd, label);
    if (!c.valid) {
      checks.push({ name: label, status: 'fail', detail: c.error });
      blockers.push(c.error);
    }
  }

  // 5. Memory check
  const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
  if (freeMemMb < config.minFreeMemMb) {
    const msg = `Low free memory (${freeMemMb} MB < ${config.minFreeMemMb} MB threshold).`;
    checks.push({ name: 'Memory', status: 'warn', detail: msg });
    warnings.push(msg);
  } else {
    checks.push({ name: 'Memory', status: 'pass', detail: `${freeMemMb} MB free` });
  }

  // 6. Disk space & workspace permissions
  try {
    fs.accessSync(config.paths.workspaces, fs.constants.W_OK);
    checks.push({ name: 'Workspace permissions', status: 'pass', detail: 'Writable' });
  } catch {
    const msg = `Workspace directory is not writable: ${config.paths.workspaces}`;
    checks.push({ name: 'Workspace permissions', status: 'fail', detail: msg });
    blockers.push(msg);
  }

  const freeDiskMb = getFreeDiskMb(config.paths.workspaces);
  if (freeDiskMb !== null) {
    if (freeDiskMb < config.minFreeDiskMb) {
      const msg = `Insufficient disk space (${freeDiskMb} MB free < ${config.minFreeDiskMb} MB required).`;
      checks.push({ name: 'Disk space', status: 'fail', detail: msg });
      blockers.push(msg);
    } else {
      checks.push({ name: 'Disk space', status: 'pass', detail: `${freeDiskMb} MB free` });
    }
  }

  // 7. Port check
  try {
    const port = await allocatePort(requestedPort, projectId);
    checks.push({ name: 'Port allocation', status: 'pass', detail: `Port ${port} available` });
  } catch (err) {
    checks.push({ name: 'Port allocation', status: 'fail', detail: err.message });
    blockers.push(err.message);
  }

  // 8. Remote framework & runtime compatibility
  let detection = null;
  if (!skipRemoteDetect && repoCheck.valid && branchCheck.valid) {
    detection = await detectFromGitHubRemote(repoCheck.owner, repoCheck.repo, branchCheck.branch, githubToken);
    if (detection.warnings && detection.warnings.length > 0) {
      warnings.push(...detection.warnings);
    }
    if (detection.termuxCompatibility && !detection.termuxCompatibility.compatible) {
      const msg = detection.termuxCompatibility.notes.join(' ') || `Unsupported runtime (${detection.runtime}) on this host.`;
      checks.push({ name: 'Runtime compatibility', status: 'warn', detail: msg });
      warnings.push(msg);
    } else if (detection.runtime && detection.runtime !== 'unknown') {
      checks.push({
        name: 'Runtime compatibility',
        status: 'pass',
        detail: `${detection.label} (${detection.confidence}% confidence)`,
      });
    }
  }

  return {
    ok: blockers.length === 0,
    blockers,
    warnings,
    checks,
    detection,
    runtimes,
  };
}

module.exports = {
  runPreflightChecks,
  getFreeDiskMb,
};
