const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execFile } = require('child_process');
const config = require('../config');
const sseHub = require('./sseHub');
const { parseCommandArgs } = require('../utils/security');
const { maskSecretsInText } = require('../utils/crypto');

class ProcessManager {
  constructor() {
    this.processes = new Map(); // projectId -> { child, pid, port, startedAt, mode }
    this.pm2Available = null;
  }

  async checkPm2Available() {
    if (config.usePm2 === 'false') return false;
    if (this.pm2Available !== null) return this.pm2Available;
    return new Promise((resolve) => {
      execFile('pm2', ['--version'], { shell: process.platform === 'win32' }, (err) => {
        this.pm2Available = !err;
        resolve(this.pm2Available);
      });
    });
  }

  getRuntimeLogPath(projectId) {
    return path.join(config.paths.logs, `${projectId}.runtime.log`);
  }

  appendRuntimeLog(projectId, stream, text, secretValues = []) {
    const masked = maskSecretsInText(text, secretValues);
    const logPath = this.getRuntimeLogPath(projectId);
    const lines = masked.split(/\r?\n/).filter((l) => l.length > 0);
    for (const line of lines) {
      const formatted = `[${new Date().toISOString()}] [${stream}] ${line}\n`;
      fs.appendFileSync(logPath, formatted, 'utf8');
      sseHub.emitProjectLog(projectId, line, stream);
    }
  }

  readRuntimeLogs(projectId, tailLines = 200) {
    const logPath = this.getRuntimeLogPath(projectId);
    if (!fs.existsSync(logPath)) return [];
    const content = fs.readFileSync(logPath, 'utf8');
    const lines = content.split(/\r?\n/).filter(Boolean);
    return lines.slice(-tailLines);
  }

  async stopProject(projectId, slug) {
    const existing = this.processes.get(projectId);
    if (existing && existing.child) {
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
      this.processes.delete(projectId);
    }

    if (await this.checkPm2Available()) {
      await new Promise((resolve) => {
        execFile('pm2', ['delete', `bs-${slug}`], { shell: process.platform === 'win32' }, () => resolve());
      });
    }
  }

  async startProject({ project, workDir, outputDir, port, envVarsObj, secretValues }) {
    await this.stopProject(project.id, project.slug);

    const isStatic = !project.startCommand || project.startCommand.trim() === '';
    let bin;
    let args;
    let cwd = workDir;

    if (isStatic) {
      const staticServerScript = path.join(__dirname, 'staticServer.js');
      bin = process.execPath;
      args = [staticServerScript, outputDir, String(port)];
      cwd = outputDir;
    } else {
      const parsed = parseCommandArgs(project.startCommand);
      bin = parsed.bin;
      args = parsed.args;
    }

    const childEnv = {
      ...process.env,
      ...envVarsObj,
      PORT: String(port),
      NODE_ENV: project.environment || 'production',
    };

    const usePm2 = await this.checkPm2Available();
    if (usePm2 && config.usePm2 === 'true') {
      // Explicit PM2 mode (recommended on Termux)
      return this._startWithPm2({ project, bin, args, cwd, port, childEnv, secretValues });
    }

    // Controlled Node supervisor (default for cross-platform reliability + direct SSE log streaming)
    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, {
        cwd,
        env: childEnv,
        shell: process.platform === 'win32' && !isStatic,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let earlyError = null;
      child.on('error', (err) => {
        earlyError = err;
        this.appendRuntimeLog(project.id, 'stderr', `Process error: ${err.message}`, secretValues);
      });

      child.stdout.on('data', (chunk) => {
        this.appendRuntimeLog(project.id, 'stdout', chunk.toString('utf8'), secretValues);
      });

      child.stderr.on('data', (chunk) => {
        this.appendRuntimeLog(project.id, 'stderr', chunk.toString('utf8'), secretValues);
      });

      child.on('exit', (code, signal) => {
        this.appendRuntimeLog(
          project.id,
          'system',
          `Process exited (code=${code}, signal=${signal})`,
          secretValues
        );
        this.processes.delete(project.id);
      });

      this.processes.set(project.id, {
        child,
        pid: child.pid,
        port,
        startedAt: new Date().toISOString(),
        mode: usePm2 ? 'supervisor (pm2-ready)' : 'supervisor',
      });

      setTimeout(() => {
        if (earlyError) return reject(earlyError);
        resolve({ pid: child.pid, port, mode: 'supervisor' });
      }, 400);
    });
  }

  _startWithPm2({ project, bin, args, cwd, port, childEnv, secretValues }) {
    return new Promise((resolve, reject) => {
      const pm2Name = `bs-${project.slug}`;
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
        '--no-autorestart',
        '--',
        ...args,
      ];
      execFile('pm2', pm2Args, { env: childEnv, shell: process.platform === 'win32' }, (err, stdout, stderr) => {
        if (err) {
          this.appendRuntimeLog(project.id, 'stderr', stderr || err.message, secretValues);
          return reject(err);
        }
        this.appendRuntimeLog(project.id, 'system', `Started via PM2 (${pm2Name}) on port ${port}`, secretValues);
        this.processes.set(project.id, {
          child: null,
          pid: null,
          port,
          startedAt: new Date().toISOString(),
          mode: 'pm2',
        });
        resolve({ pid: null, port, mode: 'pm2' });
      });
    });
  }

  async waitForHealth(port, timeoutMs = 25000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}/`, { timeout: 2000 }, (res) => {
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
      await new Promise((r) => setTimeout(r, 600));
    }
    return false;
  }

  getProcessInfo(projectId) {
    const p = this.processes.get(projectId);
    if (!p) return { running: false, pid: null, port: null, mode: null, startedAt: null };
    return {
      running: true,
      pid: p.pid,
      port: p.port,
      mode: p.mode,
      startedAt: p.startedAt,
    };
  }

  listRunningCount() {
    return this.processes.size;
  }
}

module.exports = new ProcessManager();
