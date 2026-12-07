const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const config = require('../config');
const store = require('../db/store');
const sseHub = require('./sseHub');
const { detectFrameworkFromFiles, getAvailableRuntimes } = require('./detector');

const PYTHON_FRAMEWORKS = new Set(['python', 'python-worker', 'fastapi', 'flask', 'django', 'streamlit', 'gradio']);

function isPythonProject(project, detected) {
  return PYTHON_FRAMEWORKS.has(project.framework) || (detected && detected.language === 'python');
}

function getPythonVenvEnv(workDir) {
  const venvDir = path.join(workDir, '.venv');
  const venvBin = path.join(venvDir, process.platform === 'win32' ? 'Scripts' : 'bin');
  if (!fs.existsSync(venvBin)) return {};
  return {
    VIRTUAL_ENV: venvDir,
    PATH: `${venvBin}${path.delimiter}${process.env.PATH || ''}`,
    PYTHONUNBUFFERED: '1',
  };
}
const { allocatePort } = require('./portManager');
const processManager = require('./processManager');
const { buildPublicUrl, syncCloudflareTunnelConfig } = require('../proxy/reverseProxy');
const { decryptSecret, maskSecretsInText } = require('../utils/crypto');
const {
  validateGitHubRepoUrl,
  buildAuthenticatedCloneUrl,
  sanitizeRepoUrlForLog,
  validateBranch,
  resolveSafePath,
  validateCommand,
  parseCommandArgs,
  isRepoAllowed,
} = require('../utils/security');

let activeBuilds = 0;
const activeDeployments = new Map(); // deploymentId -> { projectId, cancelled, activeChild, cancel }
const activeProjectBuilds = new Set(); // projectId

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

class StageError extends Error {
  constructor({ code, failureState, stage, message, cause = '', nextStep = '' }) {
    super(message);
    this.code = code;
    this.failureState = failureState;
    this.stage = stage;
    this.causeDetail = cause;
    this.nextStep = nextStep;
  }
}

function runSafeCommand({ cmd, args = [], cwd, env, timeoutMs, onLog, secretValues = [], deployCtrl = null }) {
  return new Promise((resolve, reject) => {
    if (deployCtrl && deployCtrl.cancelled) {
      return reject(
        new StageError({
          code: 'ERR_CANCELLED',
          failureState: 'CANCELLED',
          stage: deployCtrl.currentStage || 'UNKNOWN',
          message: 'Deployment cancelled by user.',
          nextStep: 'Trigger a new deployment when ready.',
        })
      );
    }

    const resolvedBin = resolveExecutable(cmd);
    const child = spawn(resolvedBin, args, {
      cwd,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (deployCtrl) deployCtrl.activeChild = child;

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
        setTimeout(() => {
          if (!child.killed) {
            try {
              child.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
        }, 2000).unref();
      } catch {
        // ignore
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      const text = sanitizeRepoUrlForLog(maskSecretsInText(chunk.toString('utf8'), secretValues));
      stdout += text;
      if (onLog) onLog(text);
    });

    child.stderr.on('data', (chunk) => {
      const text = sanitizeRepoUrlForLog(maskSecretsInText(chunk.toString('utf8'), secretValues));
      stderr += text;
      if (onLog) onLog(text);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      if (deployCtrl && deployCtrl.activeChild === child) deployCtrl.activeChild = null;
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (deployCtrl && deployCtrl.activeChild === child) deployCtrl.activeChild = null;
      if (deployCtrl && deployCtrl.cancelled) {
        return reject(
          new StageError({
            code: 'ERR_CANCELLED',
            failureState: 'CANCELLED',
            stage: deployCtrl.currentStage || 'UNKNOWN',
            message: 'Deployment cancelled by user.',
            nextStep: 'Trigger a new deployment when ready.',
          })
        );
      }
      if (timedOut) {
        const err = new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s`);
        err.isTimeout = true;
        return reject(err);
      }
      if (code !== 0) {
        return reject(new Error(`Command "${cmd} ${args.join(' ')}" failed with exit code ${code}`));
      }
      resolve({ stdout, stderr });
    });
  });
}

function cancelDeployment(deploymentId) {
  const ctrl = activeDeployments.get(deploymentId);
  if (!ctrl) return false;
  ctrl.cancelled = true;
  if (ctrl.activeChild) {
    try {
      ctrl.activeChild.kill('SIGTERM');
      setTimeout(() => {
        if (ctrl.activeChild && !ctrl.activeChild.killed) {
          try {
            ctrl.activeChild.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      }, 1500).unref();
    } catch {
      // ignore
    }
  }
  return true;
}

async function executeDeployment(projectId, userId, reqContext = null, options = {}) {
  if (activeProjectBuilds.has(projectId)) {
    throw new Error('A deployment for this project is already in progress.');
  }
  if (activeBuilds >= config.maxConcurrentBuilds) {
    throw new Error('Another build is currently running on the host. Please wait for it to finish.');
  }

  const project = store.findProjectById(projectId);
  if (!project) throw new Error('Project not found.');

  const deploymentId = crypto.randomUUID();
  const deployment = {
    id: deploymentId,
    projectId: project.id,
    userId,
    status: 'QUEUED',
    currentStage: 'QUEUED',
    branch: project.branch,
    commitSha: '',
    commitMessage: '',
    steps: [],
    logs: [],
    structuredLogs: [],
    publicUrl: '',
    port: null,
    services: [],
    error: null,
    structuredError: null,
    createdAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };

  store.saveDeployment(deployment, true);
  project.lastDeploymentId = deploymentId;
  // Preserve previous 'live' status if app is currently running
  if (!project.liveDeploymentId || project.status !== 'live') {
    project.status = 'building';
  }
  store.saveProject(project);

  const deployCtrl = {
    projectId: project.id,
    cancelled: false,
    activeChild: null,
    currentStage: 'QUEUED',
  };
  activeDeployments.set(deploymentId, deployCtrl);
  activeProjectBuilds.add(projectId);

  setImmediate(() => {
    runPipeline(project, deployment, reqContext, deployCtrl, options).catch(() => {});
  });

  return deployment;
}

function buildStructuredError(err, stageName, logs) {
  const excerpt = logs.slice(-8);
  if (err instanceof StageError) {
    return {
      code: err.code,
      stage: err.stage || stageName,
      message: err.message,
      cause: err.causeDetail || err.message,
      logExcerpt: excerpt,
      nextStep: err.nextStep || 'Inspect the build logs above and retry.',
    };
  }
  if (err && err.isTimeout) {
    return {
      code: 'ERR_STAGE_TIMEOUT',
      stage: stageName,
      message: err.message,
      cause: `The ${stageName} stage exceeded its configured timeout.`,
      logExcerpt: excerpt,
      nextStep: 'Check network speed / host resources or increase timeout settings.',
    };
  }
  const map = {
    VALIDATING: { code: 'ERR_VALIDATION', nextStep: 'Verify repository URL, branch, and build commands.' },
    CLONING: { code: 'ERR_GIT_CLONE', nextStep: 'Verify repository URL, branch name, and access token for private repos.' },
    INSTALLING: { code: 'ERR_INSTALL', nextStep: 'Check dependency manifest and runtime compatibility in logs.' },
    BUILDING: { code: 'ERR_BUILD', nextStep: 'Fix build errors or verify Output Directory / Build Command.' },
    STARTING: { code: 'ERR_START', nextStep: 'Verify Start Command and required environment variables.' },
    HEALTH_CHECK: { code: 'ERR_HEALTH_CHECK', nextStep: 'Ensure your app listens on process.env.PORT (or $PORT) and responds to HTTP.' },
  };
  const meta = map[stageName] || { code: 'ERR_DEPLOY_FAILED', nextStep: 'Review logs and retry deployment.' };
  return {
    code: meta.code,
    stage: stageName,
    message: err.message || 'Deployment failed',
    cause: err.message || 'Unknown error',
    logExcerpt: excerpt,
    nextStep: meta.nextStep,
  };
}

function mapFailureState(err, stageName) {
  if (err instanceof StageError) return err.failureState;
  if (err && err.isTimeout) return 'TIMED_OUT';
  const map = {
    VALIDATING: 'FAILED_CLONE',
    CLONING: 'FAILED_CLONE',
    INSTALLING: 'FAILED_INSTALL',
    BUILDING: 'FAILED_BUILD',
    STARTING: 'FAILED_START',
    HEALTH_CHECK: 'FAILED_HEALTH_CHECK',
  };
  return map[stageName] || 'FAILED_BUILD';
}

async function runPipeline(project, deployment, reqContext, deployCtrl, options = {}) {
  activeBuilds++;
  const startTime = Date.now();
  const workspaceDir = path.join(config.paths.workspaces, project.id);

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
  if (options.githubToken) {
    secretValues.push(options.githubToken);
  }

  let currentStage = 'VALIDATING';

  const log = (message, level = 'info') => {
    const clean = sanitizeRepoUrlForLog(maskSecretsInText(message, secretValues));
    const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (const line of lines) {
      const ts = new Date().toISOString();
      const entry = `[${ts}] ${line}`;
      deployment.logs.push(entry);
      if (deployment.logs.length > 1500) deployment.logs.shift();
      deployment.structuredLogs.push({
        ts,
        deploymentId: deployment.id,
        projectId: project.id,
        stage: currentStage,
        level,
        message: line,
      });
      if (deployment.structuredLogs.length > 1500) deployment.structuredLogs.shift();
      sseHub.emitDeployment(deployment.id, 'log', { line: entry, stage: currentStage, level });
    }
    store.saveDeployment(deployment, false);
  };

  const setStep = (stepName, state, status, detail = '') => {
    const now = new Date().toISOString();
    currentStage = state;
    deployCtrl.currentStage = state;
    deployment.currentStage = state;
    if (status === 'in_progress') {
      deployment.status = state;
    }

    const existing = deployment.steps.find((s) => s.name === stepName);
    if (existing) {
      existing.status = status;
      existing.state = state;
      existing.detail = detail;
      existing.updatedAt = now;
      if (status === 'done' || status === 'failed' || status === 'skipped') {
        existing.endedAt = now;
        existing.durationMs = existing.startedAt ? new Date(now) - new Date(existing.startedAt) : 0;
      }
    } else {
      deployment.steps.push({
        name: stepName,
        state,
        status,
        detail,
        startedAt: now,
        endedAt: status === 'done' || status === 'skipped' ? now : null,
        durationMs: 0,
        updatedAt: now,
      });
    }
    store.saveDeployment(deployment, true);
    sseHub.emitDeployment(deployment.id, 'step', {
      step: stepName,
      state,
      status,
      detail,
      deploymentStatus: deployment.status,
      steps: deployment.steps,
    });
  };

  try {
    // 1. VALIDATING
    setStep('Validate configuration', 'VALIDATING', 'in_progress');
    const repoCheck = validateGitHubRepoUrl(project.repoUrl);
    if (!repoCheck.valid) {
      throw new StageError({
        code: 'ERR_INVALID_REPO_URL',
        failureState: 'FAILED_CLONE',
        stage: 'VALIDATING',
        message: repoCheck.error,
        nextStep: 'Provide a valid HTTPS GitHub repository URL.',
      });
    }
    const branchCheck = validateBranch(project.branch);
    if (!branchCheck.valid) {
      throw new StageError({
        code: 'ERR_INVALID_BRANCH',
        failureState: 'FAILED_CLONE',
        stage: 'VALIDATING',
        message: branchCheck.error,
        nextStep: 'Provide a valid Git branch name.',
      });
    }
    if (!isRepoAllowed(repoCheck.normalizedUrl, store.listApprovedRepos())) {
      throw new StageError({
        code: 'ERR_REPO_NOT_APPROVED',
        failureState: 'FAILED_CLONE',
        stage: 'VALIDATING',
        message: 'Repository is not on the administrator-approved allowlist.',
        nextStep: 'Ask an administrator to approve this repository in Admin Console.',
      });
    }
    for (const [label, cmd] of [
      ['Install command', project.installCommand],
      ['Build command', project.buildCommand],
      ['Start command', project.startCommand],
    ]) {
      const c = validateCommand(cmd, label);
      if (!c.valid) {
        throw new StageError({
          code: 'ERR_INVALID_COMMAND',
          failureState: 'FAILED_BUILD',
          stage: 'VALIDATING',
          message: c.error,
          nextStep: 'Edit the command in Build Config without shell operators.',
        });
      }
    }
    setStep('Validate configuration', 'VALIDATING', 'done', `${repoCheck.owner}/${repoCheck.repo}@${branchCheck.branch}`);
    log(`Validated repository ${repoCheck.displayUrl} (branch: ${branchCheck.branch})`);

    // 2. CLONING
    setStep('Clone repository', 'CLONING', 'in_progress');
    fs.mkdirSync(workspaceDir, { recursive: true });
    const gitDir = path.join(workspaceDir, '.git');
    const gitHead = path.join(gitDir, 'HEAD');
    const cloneUrl = buildAuthenticatedCloneUrl(repoCheck.normalizedUrl, options.githubToken || envVarsObj.GITHUB_TOKEN || '');

    // Clean up corrupt/partial workspace if .git exists without HEAD or directory has leftover failed clone
    if (fs.existsSync(workspaceDir) && (!fs.existsSync(gitDir) || !fs.existsSync(gitHead))) {
      const existingEntries = fs.readdirSync(workspaceDir);
      if (existingEntries.length > 0) {
        log('Cleaning up incomplete workspace from a previous failed clone...');
        fs.rmSync(workspaceDir, { recursive: true, force: true });
        fs.mkdirSync(workspaceDir, { recursive: true });
      }
    }

    if (!fs.existsSync(gitDir)) {
      log(`Cloning ${repoCheck.displayUrl} (branch: ${branchCheck.branch})...`);
      await runSafeCommand({
        cmd: 'git',
        args: ['clone', '--progress', '--depth', '1', '--branch', branchCheck.branch, cloneUrl, '.'],
        cwd: workspaceDir,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeoutMs: config.cloneTimeoutMs,
        onLog: log,
        secretValues,
        deployCtrl,
      });
    } else {
      log(`Fetching latest commits on branch ${branchCheck.branch}...`);
      await runSafeCommand({
        cmd: 'git',
        args: ['remote', 'set-url', 'origin', cloneUrl],
        cwd: workspaceDir,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeoutMs: 10000,
        secretValues,
        deployCtrl,
      });
      await runSafeCommand({
        cmd: 'git',
        args: ['fetch', '--progress', '--depth', '1', 'origin', branchCheck.branch],
        cwd: workspaceDir,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeoutMs: config.cloneTimeoutMs,
        onLog: log,
        secretValues,
        deployCtrl,
      });
      await runSafeCommand({
        cmd: 'git',
        args: ['checkout', '-B', branchCheck.branch, `origin/${branchCheck.branch}`],
        cwd: workspaceDir,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeoutMs: 30000,
        onLog: log,
        secretValues,
        deployCtrl,
      });
    }

    try {
      const rev = await runSafeCommand({
        cmd: 'git',
        args: ['log', '-1', '--pretty=format:%h|%s'],
        cwd: workspaceDir,
        env: process.env,
        timeoutMs: 10000,
        deployCtrl,
      });
      const [sha, ...msgParts] = rev.stdout.trim().split('|');
      deployment.commitSha = sha || '';
      deployment.commitMessage = msgParts.join('|') || '';
    } catch {
      // ignore
    }
    setStep('Clone repository', 'CLONING', 'done', deployment.commitSha ? `Commit ${deployment.commitSha}` : 'Cloned');

    // Resolve root directory safely inside workspace
    const workDir = resolveSafePath(workspaceDir, project.rootDirectory || '.');
    if (!fs.existsSync(workDir)) {
      throw new StageError({
        code: 'ERR_ROOT_DIR_NOT_FOUND',
        failureState: 'FAILED_CLONE',
        stage: 'CLONING',
        message: `Root directory "${project.rootDirectory}" does not exist in repository.`,
        nextStep: 'Update Root Directory in Build Config to match a folder inside the repo.',
      });
    }

    // Detect framework & runtime compatibility
    const detected = detectFrameworkFromFiles(workDir);
    if (!project.framework || project.framework === 'auto') {
      project.framework = detected.framework;
    }
    if (detected.termuxCompatibility && !detected.termuxCompatibility.compatible) {
      throw new StageError({
        code: 'ERR_RUNTIME_INCOMPATIBLE',
        failureState: 'FAILED_INSTALL',
        stage: 'INSTALLING',
        message: detected.termuxCompatibility.notes.join(' ') || `Runtime ${detected.runtime} is not available on this host.`,
        nextStep: 'Install the required runtime in Termux or deploy to a Linux VPS worker.',
      });
    }

    const installCmd =
      project.installCommand !== undefined && project.installCommand !== null
        ? project.installCommand
        : detected.installCommand;
    const buildCmd =
      project.buildCommand !== undefined && project.buildCommand !== null
        ? project.buildCommand
        : detected.buildCommand;
    const outputDirRel =
      project.outputDirectory !== undefined && project.outputDirectory !== null && project.outputDirectory !== ''
        ? project.outputDirectory
        : detected.outputDirectory || '.';
    const startCmd =
      project.startCommand !== undefined && project.startCommand !== null
        ? project.startCommand
        : detected.startCommand;

    project.packageManager = project.packageManager || detected.packageManager;
    project.startCommand = startCmd;
    project.outputDirectory = outputDirRel;
    store.saveProject(project);
    log(`Detected: ${detected.label} (${detected.confidence}% confidence) | Runtime: ${detected.runtime} | PM: ${project.packageManager}`);

    // 3. INSTALLING (create isolated Python .venv if Python project)
    const isPy = isPythonProject(project, detected);
    if (isPy) {
      const venvDir = path.join(workDir, '.venv');
      if (!fs.existsSync(venvDir)) {
        setStep('Install dependencies', 'INSTALLING', 'in_progress', 'Creating Python virtual environment (.venv)');
        const pyBin = getAvailableRuntimes().pythonBin || 'python3';
        log(`Creating isolated Python virtual environment with ${pyBin} -m venv .venv...`);
        await runSafeCommand({
          cmd: pyBin,
          args: ['-m', 'venv', '.venv'],
          cwd: workDir,
          env: { ...process.env, ...envVarsObj },
          timeoutMs: 60000,
          onLog: log,
          secretValues,
          deployCtrl,
        });
      }
    }

    const venvEnv = isPy ? getPythonVenvEnv(workDir) : {};

    if (installCmd && installCmd.trim()) {
      setStep('Install dependencies', 'INSTALLING', 'in_progress', installCmd);
      log(`Running install: ${installCmd}`);
      const parsedInstall = parseCommandArgs(installCmd);
      await runSafeCommand({
        cmd: parsedInstall.bin,
        args: parsedInstall.args,
        cwd: workDir,
        env: { ...process.env, ...venvEnv, ...envVarsObj, ...parsedInstall.envOverrides, CI: 'true' },
        timeoutMs: config.installTimeoutMs,
        onLog: log,
        secretValues,
        deployCtrl,
      });
      setStep('Install dependencies', 'INSTALLING', 'done');
    } else {
      setStep('Install dependencies', 'INSTALLING', 'skipped', 'No install command');
    }

    const sizeMb = getDirectorySizeMb(workspaceDir);
    if (sizeMb > config.maxWorkspaceMb) {
      throw new StageError({
        code: 'ERR_STORAGE_QUOTA',
        failureState: 'FAILED_INSTALL',
        stage: 'INSTALLING',
        message: `Workspace size (${sizeMb.toFixed(1)} MB) exceeds quota (${config.maxWorkspaceMb} MB).`,
        nextStep: 'Reduce dependencies or increase MAX_WORKSPACE_MB.',
      });
    }

    // 4. BUILDING
    if (buildCmd && buildCmd.trim()) {
      setStep('Build application', 'BUILDING', 'in_progress', buildCmd);
      log(`Running build: ${buildCmd}`);
      const parsedBuild = parseCommandArgs(buildCmd);
      await runSafeCommand({
        cmd: parsedBuild.bin,
        args: parsedBuild.args,
        cwd: workDir,
        env: { ...process.env, ...venvEnv, ...envVarsObj, ...parsedBuild.envOverrides, CI: 'true' },
        timeoutMs: config.buildTimeoutMs,
        onLog: log,
        secretValues,
        deployCtrl,
      });
      setStep('Build application', 'BUILDING', 'done');
    } else {
      setStep('Build application', 'BUILDING', 'skipped', 'No build step');
    }

    const resolvedOutputDir = resolveSafePath(workDir, outputDirRel);
    if (!fs.existsSync(resolvedOutputDir)) {
      throw new StageError({
        code: 'ERR_OUTPUT_DIR_MISSING',
        failureState: 'FAILED_BUILD',
        stage: 'BUILDING',
        message: `Output directory "${outputDirRel}" not found after build.`,
        nextStep: 'Check Build Command and Output Directory settings.',
      });
    }

    // 5. STARTING (allocate port & start primary + any configured extra services)
    setStep('Start application', 'STARTING', 'in_progress');
    const port = await allocatePort(project.port || project.requestedPort || null, project.id);
    log(`Allocated isolated port ${port}`);

    // Start extra backend/worker services if configured on the project
    const extraServicesEnv = {};
    const startedServices = [];
    if (Array.isArray(project.services) && project.services.length > 0) {
      for (const svc of project.services) {
        if (!svc || !svc.name || !svc.startCommand) continue;
        const svcDir = resolveSafePath(workspaceDir, svc.rootDirectory || '.');
        const svcOut = resolveSafePath(svcDir, svc.outputDirectory || '.');
        const svcPort = await allocatePort(svc.port || null, project.id);
        await processManager.startProject({
          project,
          workDir: svcDir,
          outputDir: svcOut,
          port: svcPort,
          envVarsObj: { ...envVarsObj, ...extraServicesEnv },
          secretValues,
          serviceName: svc.name,
          startCommandOverride: svc.startCommand,
        });
        extraServicesEnv[`SERVICE_${svc.name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_URL`] = `http://127.0.0.1:${svcPort}`;
        startedServices.push({ name: svc.name, port: svcPort, rootDirectory: svc.rootDirectory || '.' });
        log(`Started service "${svc.name}" on internal port ${svcPort}`);
      }
    }

    const proc = await processManager.startProject({
      project,
      workDir,
      outputDir: resolvedOutputDir,
      port,
      envVarsObj: { ...envVarsObj, ...extraServicesEnv },
      secretValues,
      serviceName: 'web',
    });
    startedServices.unshift({ name: 'web', port, mode: proc.mode });
    deployment.services = startedServices;
    setStep('Start application', 'STARTING', 'done', `Port ${port} (${proc.mode})`);

    // 6. HEALTH_CHECK
    const healthPath = project.healthCheckPath || detected.healthCheckPath || '/';
    setStep('Health check', 'HEALTH_CHECK', 'in_progress', `Probing ${healthPath}`);
    log(`Probing http://127.0.0.1:${port}${healthPath} for readiness...`);
    const healthy = await processManager.waitForHealth(port, config.startTimeoutMs, healthPath);
    if (!healthy) {
      await processManager.stopService(project.id, project.slug, 'web');
      throw new StageError({
        code: 'ERR_HEALTH_CHECK_FAILED',
        failureState: 'FAILED_HEALTH_CHECK',
        stage: 'HEALTH_CHECK',
        message: `Application failed health check on port ${port} (${healthPath}).`,
        nextStep: 'Inspect Runtime Logs to see why the server did not bind to PORT.',
      });
    }
    setStep('Health check', 'HEALTH_CHECK', 'done', `HTTP Ready on :${port}`);

    // 7. LIVE
    const publicUrl = buildPublicUrl(project.slug, reqContext);
    project.port = port;
    project.status = 'live';
    project.publicUrl = publicUrl;
    project.liveDeploymentId = deployment.id;
    store.saveProject(project);
    syncCloudflareTunnelConfig();

    deployment.port = port;
    deployment.publicUrl = publicUrl;
    deployment.status = 'LIVE';
    deployment.currentStage = 'LIVE';
    deployment.durationMs = Date.now() - startTime;
    deployment.finishedAt = new Date().toISOString();
    store.saveDeployment(deployment, true);

    log(`Deployment LIVE at ${publicUrl} in ${(deployment.durationMs / 1000).toFixed(1)}s`);
    sseHub.emitDeployment(deployment.id, 'completed', {
      status: 'LIVE',
      publicUrl,
      port,
      durationMs: deployment.durationMs,
      steps: deployment.steps,
    });
  } catch (err) {
    const failureState = mapFailureState(err, currentStage);
    const structuredError = buildStructuredError(err, currentStage, deployment.logs);
    const errMsg = maskSecretsInText(structuredError.message, secretValues);
    log(`ERROR [${structuredError.code}] at ${currentStage}: ${errMsg}`, 'error');

    // Mark any in-progress step as failed
    const now = new Date().toISOString();
    for (const step of deployment.steps) {
      if (step.status === 'in_progress') {
        step.status = 'failed';
        step.endedAt = now;
        step.durationMs = step.startedAt ? new Date(now) - new Date(step.startedAt) : 0;
        step.detail = errMsg;
      }
    }

    deployment.status = failureState;
    deployment.currentStage = failureState;
    deployment.error = errMsg;
    deployment.structuredError = structuredError;
    deployment.durationMs = Date.now() - startTime;
    deployment.finishedAt = now;
    store.saveDeployment(deployment, true);

    // Preserve previous live deployment if it is still running!
    const procInfo = processManager.getProcessInfo(project.id);
    if (project.liveDeploymentId && procInfo.running) {
      project.status = 'live';
    } else {
      project.status = 'failed';
    }
    store.saveProject(project);

    sseHub.emitDeployment(deployment.id, 'failed', {
      status: failureState,
      error: errMsg,
      structuredError,
      steps: deployment.steps,
    });
  } finally {
    activeBuilds = Math.max(0, activeBuilds - 1);
    activeDeployments.delete(deployment.id);
    activeProjectBuilds.delete(project.id);
  }
}

module.exports = {
  executeDeployment,
  cancelDeployment,
  getDirectorySizeMb,
  StageError,
};
