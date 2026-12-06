const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const config = require('../config');
const store = require('../db/store');
const sseHub = require('./sseHub');
const { detectFrameworkFromFiles } = require('./detector');
const { allocatePort } = require('./portManager');
const processManager = require('./processManager');
const { buildPublicUrl, syncCloudflareTunnelConfig } = require('../proxy/reverseProxy');
const { decryptSecret, maskSecretsInText } = require('../utils/crypto');
const {
  validateGitHubRepoUrl,
  validateBranch,
  resolveSafePath,
  validateCommand,
  parseCommandArgs,
  isRepoAllowed,
} = require('../utils/security');

let activeBuilds = 0;

function getDirectorySizeMb(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let totalBytes = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          totalBytes += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  }
  return totalBytes / (1024 * 1024);
}

function resolveExecutable(cmd) {
  if (process.platform === 'win32' && ['npm', 'npx', 'pnpm', 'yarn', 'pm2'].includes(cmd)) {
    return `${cmd}.cmd`;
  }
  return cmd;
}

function runSafeCommand({ cmd, args = [], cwd, env, timeoutMs, onLog, secretValues = [] }) {
  return new Promise((resolve, reject) => {
    const resolvedBin = resolveExecutable(cmd);
    const child = spawn(resolvedBin, args, {
      cwd,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      const text = maskSecretsInText(chunk.toString('utf8'), secretValues);
      stdout += text;
      if (onLog) onLog(text);
    });

    child.stderr.on('data', (chunk) => {
      const text = maskSecretsInText(chunk.toString('utf8'), secretValues);
      stderr += text;
      if (onLog) onLog(text);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        return reject(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s`));
      }
      if (code !== 0) {
        return reject(new Error(`Command "${cmd} ${args.join(' ')}" failed with exit code ${code}`));
      }
      resolve({ stdout, stderr });
    });
  });
}

async function executeDeployment(projectId, userId, reqContext = null) {
  if (activeBuilds >= config.maxConcurrentBuilds) {
    throw new Error('Another build is currently running on the Redmi 9i. Please wait a moment and try again.');
  }

  const project = store.findProjectById(projectId);
  if (!project) throw new Error('Project not found.');

  const deploymentId = crypto.randomUUID();
  const deployment = {
    id: deploymentId,
    projectId: project.id,
    userId,
    status: 'building',
    branch: project.branch,
    commitSha: '',
    commitMessage: '',
    steps: [],
    logs: [],
    publicUrl: '',
    port: null,
    error: null,
    createdAt: new Date().toISOString(),
    finishedAt: null,
  };

  store.saveDeployment(deployment);
  project.status = 'building';
  project.lastDeploymentId = deploymentId;
  store.saveProject(project);

  // Run async in background so HTTP caller gets deploymentId immediately and subscribes to SSE
  setImmediate(() => {
    runPipeline(project, deployment, reqContext).catch(() => {});
  });

  return deployment;
}

async function runPipeline(project, deployment, reqContext) {
  activeBuilds++;
  const startTime = Date.now();
  const workspaceDir = path.join(config.paths.workspaces, project.id);

  // Load & decrypt project environment variables
  const rawEnvRecords = store
    .listEnvVarsByProject(project.id)
    .filter((e) => !e.environment || e.environment === (project.environment || 'production'));

  const envVarsObj = {};
  const secretValues = [];
  for (const rec of rawEnvRecords) {
    const val = decryptSecret(rec.encryptedValue);
    envVarsObj[rec.key] = val;
    if (val) secretValues.push(val);
  }

  const log = (message) => {
    const clean = maskSecretsInText(message, secretValues);
    const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (const line of lines) {
      const entry = `[${new Date().toISOString()}] ${line}`;
      deployment.logs.push(entry);
      if (deployment.logs.length > 1000) deployment.logs.shift();
      sseHub.emitDeployment(deployment.id, 'log', { line: entry });
    }
    store.saveDeployment(deployment);
  };

  const setStep = (stepName, status, detail = '') => {
    const existing = deployment.steps.find((s) => s.name === stepName);
    if (existing) {
      existing.status = status;
      existing.detail = detail;
      existing.updatedAt = new Date().toISOString();
    } else {
      deployment.steps.push({
        name: stepName,
        status,
        detail,
        updatedAt: new Date().toISOString(),
      });
    }
    store.saveDeployment(deployment);
    sseHub.emitDeployment(deployment.id, 'step', {
      step: stepName,
      status,
      detail,
      steps: deployment.steps,
    });
  };

  try {
    // 1-3. Validate repo, branch, allowlist, commands
    setStep('Validate configuration', 'in_progress');
    const repoCheck = validateGitHubRepoUrl(project.repoUrl);
    if (!repoCheck.valid) throw new Error(repoCheck.error);
    const branchCheck = validateBranch(project.branch);
    if (!branchCheck.valid) throw new Error(branchCheck.error);
    if (!isRepoAllowed(repoCheck.normalizedUrl, store.listApprovedRepos())) {
      throw new Error('Repository is not on the administrator-approved list for this Redmi prototype.');
    }
    for (const [label, cmd] of [
      ['Install command', project.installCommand],
      ['Build command', project.buildCommand],
      ['Start command', project.startCommand],
    ]) {
      const c = validateCommand(cmd, label);
      if (!c.valid) throw new Error(c.error);
    }
    setStep('Validate configuration', 'done', `${repoCheck.owner}/${repoCheck.repo}@${branchCheck.branch}`);
    log(`Validated repository ${repoCheck.displayUrl} (branch: ${branchCheck.branch})`);

    // 4-6. Workspace & Git clone/checkout
    setStep('Clone repository', 'in_progress');
    fs.mkdirSync(workspaceDir, { recursive: true });
    const gitDir = path.join(workspaceDir, '.git');

    if (!fs.existsSync(gitDir)) {
      log(`Cloning ${repoCheck.normalizedUrl} into isolated workspace...`);
      await runSafeCommand({
        cmd: 'git',
        args: ['clone', '--depth', '1', '--branch', branchCheck.branch, repoCheck.normalizedUrl, '.'],
        cwd: workspaceDir,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeoutMs: config.buildTimeoutMs,
        onLog: log,
        secretValues,
      });
    } else {
      log(`Fetching latest commits on branch ${branchCheck.branch}...`);
      await runSafeCommand({
        cmd: 'git',
        args: ['fetch', '--depth', '1', 'origin', branchCheck.branch],
        cwd: workspaceDir,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeoutMs: config.buildTimeoutMs,
        onLog: log,
        secretValues,
      });
      await runSafeCommand({
        cmd: 'git',
        args: ['checkout', '-B', branchCheck.branch, `origin/${branchCheck.branch}`],
        cwd: workspaceDir,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeoutMs: 30000,
        onLog: log,
        secretValues,
      });
    }

    // Capture commit SHA & message
    try {
      const rev = await runSafeCommand({
        cmd: 'git',
        args: ['log', '-1', '--pretty=format:%h|%s'],
        cwd: workspaceDir,
        env: process.env,
        timeoutMs: 10000,
      });
      const [sha, ...msgParts] = rev.stdout.trim().split('|');
      deployment.commitSha = sha || '';
      deployment.commitMessage = msgParts.join('|') || '';
    } catch {
      // ignore
    }
    setStep('Clone repository', 'done', deployment.commitSha ? `Commit ${deployment.commitSha}` : 'Cloned');

    // Resolve root directory safely inside workspace
    const workDir = resolveSafePath(workspaceDir, project.rootDirectory || '.');
    if (!fs.existsSync(workDir)) {
      throw new Error(`Root directory "${project.rootDirectory}" does not exist in repository.`);
    }

    // 7. Auto-detect framework & package manager if preset is 'auto' or commands are empty
    setStep('Detect framework', 'in_progress');
    const detected = detectFrameworkFromFiles(workDir);
    if (!project.framework || project.framework === 'auto') {
      project.framework = detected.framework;
    }
    const installCmd = project.installCommand !== undefined && project.installCommand !== null
      ? project.installCommand
      : detected.installCommand;
    const buildCmd = project.buildCommand !== undefined && project.buildCommand !== null
      ? project.buildCommand
      : detected.buildCommand;
    const outputDirRel = project.outputDirectory || detected.outputDirectory || '.';
    const startCmd = project.startCommand !== undefined && project.startCommand !== null
      ? project.startCommand
      : detected.startCommand;

    project.packageManager = project.packageManager || detected.packageManager;
    project.startCommand = startCmd;
    project.outputDirectory = outputDirRel;
    store.saveProject(project);
    setStep('Detect framework', 'done', `${detected.label} (${project.packageManager})`);
    log(`Framework: ${detected.label} | PM: ${project.packageManager} | Output: ${outputDirRel}`);

    // 8. Install dependencies
    if (installCmd && installCmd.trim()) {
      setStep('Install dependencies', 'in_progress');
      log(`Running install: ${installCmd}`);
      const parsedInstall = parseCommandArgs(installCmd);
      await runSafeCommand({
        cmd: parsedInstall.bin,
        args: parsedInstall.args,
        cwd: workDir,
        env: { ...process.env, ...envVarsObj, CI: 'true' },
        timeoutMs: config.buildTimeoutMs,
        onLog: log,
        secretValues,
      });
      setStep('Install dependencies', 'done');
    } else {
      setStep('Install dependencies', 'skipped', 'No install command');
    }

    // Check workspace storage quota
    const sizeMb = getDirectorySizeMb(workspaceDir);
    if (sizeMb > config.maxWorkspaceMb) {
      throw new Error(`Workspace size (${sizeMb.toFixed(1)} MB) exceeds quota (${config.maxWorkspaceMb} MB).`);
    }

    // 9-10. Build project
    if (buildCmd && buildCmd.trim()) {
      setStep('Build application', 'in_progress');
      log(`Running build: ${buildCmd}`);
      const parsedBuild = parseCommandArgs(buildCmd);
      await runSafeCommand({
        cmd: parsedBuild.bin,
        args: parsedBuild.args,
        cwd: workDir,
        env: { ...process.env, ...envVarsObj, CI: 'true' },
        timeoutMs: config.buildTimeoutMs,
        onLog: log,
        secretValues,
      });
      setStep('Build application', 'done');
    } else {
      setStep('Build application', 'skipped', 'No build step');
    }

    // 11. Validate output directory
    setStep('Validate output', 'in_progress');
    const resolvedOutputDir = resolveSafePath(workDir, outputDirRel);
    if (!fs.existsSync(resolvedOutputDir)) {
      throw new Error(`Output directory "${outputDirRel}" not found after build.`);
    }
    setStep('Validate output', 'done', outputDirRel);

    // 12. Allocate unique available port
    setStep('Allocate port & start', 'in_progress');
    const port = await allocatePort(project.port || project.requestedPort || null, project.id);
    log(`Allocated isolated port ${port}`);

    // 13. Start application
    const proc = await processManager.startProject({
      project,
      workDir,
      outputDir: resolvedOutputDir,
      port,
      envVarsObj,
      secretValues,
    });
    setStep('Allocate port & start', 'done', `Port ${port} (${proc.mode})`);

    // 14. Health check
    setStep('Health check', 'in_progress');
    log(`Probing http://127.0.0.1:${port}/ for readiness...`);
    const healthy = await processManager.waitForHealth(port, 25000);
    if (!healthy) {
      await processManager.stopProject(project.id, project.slug);
      throw new Error(`Application failed health check on port ${port}. Check runtime logs.`);
    }
    setStep('Health check', 'done', 'HTTP 200 OK');

    // 15-18. Register with reverse proxy & Cloudflare Named Tunnel config
    setStep('Publish route', 'in_progress');
    const publicUrl = buildPublicUrl(project.slug, reqContext);
    project.port = port;
    project.status = 'live';
    project.publicUrl = publicUrl;
    store.saveProject(project);
    syncCloudflareTunnelConfig();

    deployment.port = port;
    deployment.publicUrl = publicUrl;
    deployment.status = 'live';
    deployment.durationMs = Date.now() - startTime;
    deployment.finishedAt = new Date().toISOString();
    store.saveDeployment(deployment);

    setStep('Publish route', 'done', publicUrl);
    log(`Deployment LIVE at ${publicUrl} in ${(deployment.durationMs / 1000).toFixed(1)}s`);
    sseHub.emitDeployment(deployment.id, 'completed', {
      status: 'live',
      publicUrl,
      port,
      durationMs: deployment.durationMs,
    });
  } catch (err) {
    const errMsg = maskSecretsInText(err.message, secretValues);
    log(`ERROR: ${errMsg}`);
    deployment.status = 'failed';
    deployment.error = errMsg;
    deployment.durationMs = Date.now() - startTime;
    deployment.finishedAt = new Date().toISOString();
    store.saveDeployment(deployment);

    project.status = 'failed';
    store.saveProject(project);

    sseHub.emitDeployment(deployment.id, 'failed', {
      status: 'failed',
      error: errMsg,
    });
  } finally {
    activeBuilds = Math.max(0, activeBuilds - 1);
  }
}

module.exports = {
  executeDeployment,
  getDirectorySizeMb,
};
