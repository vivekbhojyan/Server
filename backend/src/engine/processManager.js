const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, execFile } = require('child_process');
const config = require('../config');
const sseHub = require('./sseHub');
const { parseCommandArgs } = require('../utils/security');
const { maskSecretsInText } = require('../utils/crypto');

function resolveExecutable(cmd) {
  if (process.platform === 'win32' && ['npm', 'npx', 'pnpm', 'yarn', 'pm2'].includes(cmd)) {
    return `${cmd}.cmd`;
  }
  return cmd;
}

class ProcessManager {
  constructor() {
    this.processes = new Map(); // `${projectId}:${serviceName}` -> record
    this.pm2Available = null;
  }

  _key(projectId, serviceName = 'web') {
    return `${projectId}:${serviceName}`;
  }

  async checkPm2Available() {
    if (config.usePm2 === 'false') return false;
    if (this.pm2Available !== null) return this.pm2Available;
    return new Promise((resolve) => {
      execFile(resolveExecutable('pm2'), ['--version'], (err) => {
        this.pm2Available = !err;
        resolve(this.pm2Available);
      });
    });
  }

  getRuntimeLogPath(projectId) {
    return path.join(config.paths.logs, `${projectId}.runtime.log`);
  }

  appendRuntimeLog(projectId, stream, text, secretValues = [], serviceName = 'web') {
    const masked = maskSecretsInText(text, secretValues);
    const logPath = this.getRuntimeLogPath(projectId);
    const lines = masked.split(/\r?\n/).filter((l) => l.length > 0);
    for (const line of lines) {
      const prefix = serviceName !== 'web' ? `[${serviceName}] ` : '';
      const formatted = `[${new Date().toISOString()}] [${stream}] ${prefix}${line}\n`;
      fs.appendFileSync(logPath, formatted, 'utf8');
      sseHub.emitProjectLog(projectId, `${prefix}${line}`, stream);
    }
  }

  readRuntimeLogs(projectId, tailLines = 200) {
    const logPath = this.getRuntimeLogPath(projectId);
    if (!fs.existsSync(logPath)) return [];
    const content = fs.readFileSync(logPath, 'utf8');
    const lines = content.split(/\r?\n/).filter(Boolean);
    return lines.slice(-tailLines);
  }

  async stopService(projectId, slug, serviceName = 'web') {
    const key = this._key(projectId, serviceName);
    const existing = this.processes.get(key);
    if (existing) {
      existing.intentionallyStopped = true;
      if (existing.child) {
        const child = existing.child;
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
          }, 3000).unref();
        } catch {
          // ignore
        }
      }
      this.processes.delete(key);
    }

    if (await this.checkPm2Available()) {
      const pm2Name = serviceName === 'web' ? `bs-${slug}` : `bs-${slug}-${serviceName}`;
      await new Promise((resolve) => {
        execFile(resolveExecutable('pm2'), ['delete', pm2Name], () => resolve());
      });
    }
  }

  async stopProject(projectId, slug) {
    const keys = Array.from(this.processes.keys()).filter((k) => k.startsWith(`${projectId}:`));
    if (keys.length === 0) {
      await this.stopService(projectId, slug, 'web');
      return;
    }
    for (const k of keys) {
      const serviceName = k.slice(projectId.length + 1);
      await this.stopService(projectId, slug, serviceName);
    }
  }

  async startProject({
    project,
    workDir,
    outputDir,
    port,
    envVarsObj,
    secretValues = [],
    serviceName = 'web',
    startCommandOverride = null,
    restartCount = 0,
  }) {
    await this.stopService(project.id, project.slug, serviceName);

    const effectiveStartCmd = startCommandOverride !== null ? startCommandOverride : project.startCommand;
    const isStatic = !effectiveStartCmd || effectiveStartCmd.trim() === '';
    let bin;
    let args;
    let cmdEnvOverrides = {};
    let cwd = workDir;

    const venvDir = path.join(workDir, '.venv');
    const venvBin = path.join(venvDir, process.platform === 'win32' ? 'Scripts' : 'bin');
    const hasVenv = fs.existsSync(venvBin);

    if (isStatic) {
      const staticServerScript = path.join(__dirname, 'staticServer.js');
      bin = process.execPath;
      args = [staticServerScript, outputDir, String(port)];
      cwd = outputDir;
    } else {
      const parsed = parseCommandArgs(effectiveStartCmd, { PORT: port });
      bin = resolveExecutable(parsed.bin);
      if (hasVenv) {
        const candidate = path.join(venvBin, process.platform === 'win32' ? `${parsed.bin}.exe` : parsed.bin);
        const candidateBare = path.join(venvBin, parsed.bin);
        if (fs.existsSync(candidate)) bin = candidate;
        else if (fs.existsSync(candidateBare)) bin = candidateBare;
        else if (parsed.bin === 'python3' || parsed.bin === 'python') {
          const pyExe = path.join(venvBin, process.platform === 'win32' ? 'python.exe' : 'python');
          if (fs.existsSync(pyExe)) bin = pyExe;
        }
      }
      args = parsed.args;
      cmdEnvOverrides = parsed.envOverrides || {};
    }

    const venvEnv = hasVenv
      ? {
          VIRTUAL_ENV: venvDir,
          PATH: `${venvBin}${path.delimiter}${process.env.PATH || ''}`,
          PYTHONUNBUFFERED: '1',
        }
      : {};

    const childEnv = {
      ...process.env,
      ...venvEnv,
      ...envVarsObj,
      ...cmdEnvOverrides,
      PORT: String(port),
      NODE_ENV: project.environment || 'production',
    };

    const usePm2 = await this.checkPm2Available();
    if (usePm2 && config.usePm2 === 'true') {
      return this._startWithPm2({ project, bin, args, cwd, port, childEnv, secretValues, serviceName });
    }

    const key = this._key(project.id, serviceName);
    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, {
        cwd,
        env: childEnv,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const record = {
        child,
        pid: child.pid,
        port,
        serviceName,
        startedAt: new Date().toISOString(),
        mode: usePm2 ? 'supervisor (pm2-ready)' : 'supervisor',
        restartCount,
        intentionallyStopped: false,
        lastExitCode: null,
        launchArgs: { project, workDir, outputDir, port, envVarsObj, secretValues, serviceName, startCommandOverride },
      };
      this.processes.set(key, record);

      let earlyError = null;
      child.on('error', (err) => {
        earlyError = err;
        this.appendRuntimeLog(project.id, 'stderr', `Process error: ${err.message}`, secretValues, serviceName);
      });

      child.stdout.on('data', (chunk) => {
        this.appendRuntimeLog(project.id, 'stdout', chunk.toString('utf8'), secretValues, serviceName);
      });

      child.stderr.on('data', (chunk) => {
        this.appendRuntimeLog(project.id, 'stderr', chunk.toString('utf8'), secretValues, serviceName);
      });

      child.on('exit', (code, signal) => {
        record.lastExitCode = code;
        this.appendRuntimeLog(
          project.id,
          'system',
          `Process exited (code=${code}, signal=${signal})`,
          secretValues,
          serviceName
        );
        if (this.processes.get(key) === record) {
          this.processes.delete(key);
        }

        // Auto-restart policy if unexpected crash
        const policy = project.restartPolicy || config.restartPolicy || 'on-failure';
        const shouldRestart =
          !record.intentionallyStopped &&
          ((policy === 'always') || (policy === 'on-failure' && code !== 0)) &&
          record.restartCount < config.maxRestarts;

        if (shouldRestart) {
          const nextCount = record.restartCount + 1;
          this.appendRuntimeLog(
            project.id,
            'system',
            `Restarting service (${nextCount}/${config.maxRestarts}) in 1500ms...`,
            secretValues,
            serviceName
          );
          setTimeout(() => {
            this.startProject({
              ...record.launchArgs,
              restartCount: nextCount,
            }).catch((err) => {
              this.appendRuntimeLog(project.id, 'stderr', `Auto-restart failed: ${err.message}`, secretValues, serviceName);
            });
          }, 1500).unref();
        }
      });

      setTimeout(() => {
        if (earlyError) return reject(earlyError);
        if (record.lastExitCode !== null && record.lastExitCode !== 0) {
          return reject(new Error(`Process exited immediately with code ${record.lastExitCode}`));
        }
        resolve({ pid: child.pid, port, mode: record.mode, serviceName });
      }, 450);
    });
  }

  _startWithPm2({ project, bin, args, cwd, port, childEnv, secretValues, serviceName = 'web' }) {
    return new Promise((resolve, reject) => {
      const pm2Name = serviceName === 'web' ? `bs-${project.slug}` : `bs-${project.slug}-${serviceName}`;
      const logPath = this.getRuntimeLogPath(project.id);
      const pm2Args = [
        'start',
        bin,
        '--name',
        pm2Name,
        '--cwd',
        cwd,
        '--output',
        logPath,
        '--error',
        logPath,
        '--',
        ...args,
      ];
      execFile(resolveExecutable('pm2'), pm2Args, { env: childEnv }, (err, stdout, stderr) => {
        if (err) {
          this.appendRuntimeLog(project.id, 'stderr', stderr || err.message, secretValues, serviceName);
          return reject(err);
        }
        this.appendRuntimeLog(project.id, 'system', `Started via PM2 (${pm2Name}) on port ${port}`, secretValues, serviceName);
        this.processes.set(this._key(project.id, serviceName), {
          child: null,
          pid: null,
          port,
          serviceName,
          startedAt: new Date().toISOString(),
          mode: 'pm2',
          restartCount: 0,
        });
        resolve({ pid: null, port, mode: 'pm2', serviceName });
      });
    });
  }

  isPortListening(port) {
    return new Promise((resolve) => {
      const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
        socket.destroy();
        resolve(true);
      });
      socket.on('error', () => resolve(false));
      socket.setTimeout(1000, () => {
        socket.destroy();
        resolve(false);
      });
    });
  }

  async waitForHealth(port, timeoutMs = 25000, healthPath = '/') {
    const start = Date.now();
    const cleanPath = healthPath && healthPath.startsWith('/') ? healthPath : '/';
    while (Date.now() - start < timeoutMs) {
      const listening = await this.isPortListening(port);
      if (listening) {
        const ok = await new Promise((resolve) => {
          const req = http.get(`http://127.0.0.1:${port}${cleanPath}`, { timeout: 2500 }, (res) => {
            res.resume();
            resolve(res.statusCode >= 200 && res.statusCode < 500);
          });
          req.on('error', () => resolve(false));
          req.on('timeout', () => {
            req.destroy();
            resolve(false);
          });
        });
        if (ok) return true;
      }
      await new Promise((r) => setTimeout(r, 600));
    }
    return false;
  }

  getProcessInfo(projectId) {
    const services = [];
    for (const [k, rec] of this.processes.entries()) {
      if (k.startsWith(`${projectId}:`)) {
        services.push({
          serviceName: rec.serviceName,
          running: true,
          pid: rec.pid,
          port: rec.port,
          mode: rec.mode,
          startedAt: rec.startedAt,
          restartCount: rec.restartCount || 0,
        });
      }
    }
    if (services.length === 0) {
      return { running: false, pid: null, port: null, mode: null, startedAt: null, services: [] };
    }
    const primary = services.find((s) => s.serviceName === 'web') || services[0];
    return {
      running: true,
      pid: primary.pid,
      port: primary.port,
      mode: primary.mode,
      startedAt: primary.startedAt,
      restartCount: primary.restartCount,
      services,
    };
  }

  listRunningCount() {
    return this.processes.size;
  }
}

module.exports = new ProcessManager();
