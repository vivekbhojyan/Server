const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const config = require('../config');
const { hashPassword } = require('../utils/crypto');

const DB_FILE = path.join(config.paths.data, 'db.json');
const SYNC_QUEUE_FILE = path.join(config.paths.data, 'sync-queue.jsonl');

const DEFAULT_STATE = {
  users: [],
  projects: [],
  deployments: [],
  envVars: [],
  approvedRepos: [],
  auditLogs: [],
  syncStatus: {
    postgresConfigured: Boolean(config.databaseUrl),
    postgresConnected: false,
    lastSyncAt: null,
    pendingEvents: 0,
    lastError: null,
  },
};

class HybridStore {
  constructor() {
    this.state = JSON.parse(JSON.stringify(DEFAULT_STATE));
    this.pool = null;
    this.syncTimer = null;
    this._deploymentFlushTimers = new Map();
  }

  async init() {
    this._loadLocal();
    this.recoverIncompleteDeployments();
    await this._seedDefaultAdmin();
    if (config.databaseUrl) {
      await this._initPostgres();
    }
    this.syncTimer = setInterval(() => {
      this.flushSyncQueue().catch(() => {});
    }, 30000);
    if (this.syncTimer.unref) this.syncTimer.unref();
  }

  recoverIncompleteDeployments() {
    const activeStates = new Set([
      'building',
      'QUEUED',
      'VALIDATING',
      'CLONING',
      'INSTALLING',
      'BUILDING',
      'STARTING',
      'HEALTH_CHECK',
    ]);
    let recovered = 0;
    const now = new Date().toISOString();

    for (const dep of this.state.deployments) {
      if (activeStates.has(dep.status)) {
        dep.status = 'FAILED_RESTART';
        dep.error = 'Backend restarted while deployment was in progress.';
        dep.structuredError = {
          code: 'ERR_BACKEND_RESTART',
          stage: dep.currentStage || 'UNKNOWN',
          message: 'Backend restarted while deployment was in progress.',
          cause: 'Server process or PM2 restarted before deployment completed.',
          logExcerpt: (dep.logs || []).slice(-5),
          nextStep: 'Click Retry Deployment to run a clean build.',
        };
        dep.finishedAt = now;
        for (const step of dep.steps || []) {
          if (step.status === 'in_progress') {
            step.status = 'failed';
            step.endedAt = now;
            step.detail = 'Interrupted by backend restart';
          }
        }
        this._enqueueSync('deployments', 'upsert', dep);
        recovered++;

        const project = this.findProjectById(dep.projectId);
        if (project && activeStates.has(project.status)) {
          if (project.liveDeploymentId && project.publicUrl) {
            project.status = 'stopped';
          } else {
            project.status = 'failed';
          }
          project.updatedAt = now;
          this._enqueueSync('projects', 'upsert', project);
        }
      }
    }

    if (recovered > 0) {
      this._persistLocal();
      console.warn(`[RECOVERY] Recovered ${recovered} incomplete deployment(s) after backend restart.`);
    }
    return recovered;
  }

  _loadLocal() {
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        this.state = { ...DEFAULT_STATE, ...JSON.parse(raw) };
      } catch {
        this.state = JSON.parse(JSON.stringify(DEFAULT_STATE));
      }
    } else {
      this.state = JSON.parse(JSON.stringify(DEFAULT_STATE));
      this._persistLocal();
    }
    this.state.syncStatus = {
      ...DEFAULT_STATE.syncStatus,
      ...(this.state.syncStatus || {}),
      postgresConfigured: Boolean(config.databaseUrl),
      pendingEvents: this._countPendingQueue(),
    };
  }

  _persistLocal() {
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpFile, DB_FILE);
  }

  _enqueueSync(entity, action, payload) {
    const event = {
      id: crypto.randomUUID(),
      entity,
      action,
      payload,
      ts: new Date().toISOString(),
    };
    fs.appendFileSync(SYNC_QUEUE_FILE, JSON.stringify(event) + '\n', 'utf8');
    this.state.syncStatus.pendingEvents = this._countPendingQueue();
  }

  _countPendingQueue() {
    if (!fs.existsSync(SYNC_QUEUE_FILE)) return 0;
    const content = fs.readFileSync(SYNC_QUEUE_FILE, 'utf8').trim();
    if (!content) return 0;
    return content.split('\n').filter(Boolean).length;
  }

  async _seedDefaultAdmin() {
    const existingAdmin = this.state.users.find((u) => u.role === 'admin');
    if (existingAdmin) {
      return;
    }

    const initialPassword = config.adminInitialPassword;
    if (!initialPassword || initialPassword.length < 8) {
      console.warn(
        '[AUTH] No administrator account exists yet and ADMIN_INITIAL_PASSWORD is not set (>= 8 chars). ' +
          'Initialize the first admin via POST /api/auth/setup-admin or set ADMIN_INITIAL_PASSWORD in backend/.env.'
      );
      return;
    }

    const adminPasswordHash = await hashPassword(initialPassword);
    const admin = {
      id: crypto.randomUUID(),
      name: 'Platform Admin',
      email: String(config.adminEmail).trim().toLowerCase(),
      passwordHash: adminPasswordHash,
      role: 'admin',
      githubUsername: '',
      createdAt: new Date().toISOString(),
    };
    this.state.users.push(admin);
    this._persistLocal();
    this._enqueueSync('users', 'upsert', admin);
    console.log(`[AUTH] Initialized first administrator account (${admin.email}).`);
  }

  hasAdmin() {
    return this.state.users.some((u) => u.role === 'admin');
  }

  async _initPostgres() {
    try {
      this.pool = new Pool({
        connectionString: config.databaseUrl,
        ssl: config.nodeEnv === 'production' ? { rejectUnauthorized: false } : false,
        connectionTimeoutMillis: 4000,
      });
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          github_username TEXT DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL
        );
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          name TEXT NOT NULL,
          slug TEXT UNIQUE NOT NULL,
          repo_url TEXT NOT NULL,
          branch TEXT NOT NULL,
          framework TEXT NOT NULL,
          status TEXT NOT NULL,
          port INTEGER,
          public_url TEXT,
          custom_domain TEXT DEFAULT '',
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        );
        CREATE TABLE IF NOT EXISTS deployments (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          status TEXT NOT NULL,
          commit_sha TEXT DEFAULT '',
          public_url TEXT DEFAULT '',
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        );
        CREATE TABLE IF NOT EXISTS env_vars (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          key TEXT NOT NULL,
          encrypted_value TEXT NOT NULL,
          environment TEXT NOT NULL DEFAULT 'production',
          updated_at TIMESTAMPTZ NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          action TEXT NOT NULL,
          details JSONB,
          created_at TIMESTAMPTZ NOT NULL
        );
      `);
      this.state.syncStatus.postgresConnected = true;
      this.state.syncStatus.lastError = null;
      await this.flushSyncQueue();
    } catch (err) {
      this.state.syncStatus.postgresConnected = false;
      this.state.syncStatus.lastError = err.message;
    }
    this._persistLocal();
  }

  async flushSyncQueue() {
    if (!this.pool || !fs.existsSync(SYNC_QUEUE_FILE)) return { synced: 0 };
    const raw = fs.readFileSync(SYNC_QUEUE_FILE, 'utf8').trim();
    if (!raw) return { synced: 0 };
    const lines = raw.split('\n').filter(Boolean);
    const remaining = [];
    let synced = 0;

    for (const line of lines) {
      try {
        const evt = JSON.parse(line);
        await this._applyPgEvent(evt);
        synced++;
      } catch (err) {
        remaining.push(line);
        this.state.syncStatus.lastError = err.message;
      }
    }

    fs.writeFileSync(SYNC_QUEUE_FILE, remaining.length ? remaining.join('\n') + '\n' : '', 'utf8');
    this.state.syncStatus.pendingEvents = remaining.length;
    this.state.syncStatus.lastSyncAt = new Date().toISOString();
    this.state.syncStatus.postgresConnected = remaining.length === 0;
    this._persistLocal();
    return { synced, remaining: remaining.length };
  }

  async _applyPgEvent(evt) {
    const { entity, action, payload } = evt;
    if (entity === 'users' && action === 'upsert') {
      await this.pool.query(
        `INSERT INTO users (id, name, email, password_hash, role, github_username, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET name=$2, email=$3, role=$5, github_username=$6`,
        [payload.id, payload.name, payload.email, payload.passwordHash, payload.role, payload.githubUsername || '', payload.createdAt]
      );
    } else if (entity === 'projects' && action === 'upsert') {
      await this.pool.query(
        `INSERT INTO projects (id, user_id, name, slug, repo_url, branch, framework, status, port, public_url, custom_domain, data, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO UPDATE SET branch=$6, framework=$7, status=$8, port=$9, public_url=$10, custom_domain=$11, data=$12, updated_at=$13`,
        [
          payload.id,
          payload.userId,
          payload.name,
          payload.slug,
          payload.repoUrl,
          payload.branch,
          payload.framework,
          payload.status,
          payload.port || null,
          payload.publicUrl || '',
          payload.customDomain || '',
          JSON.stringify(payload),
          payload.updatedAt || new Date().toISOString(),
        ]
      );
    } else if (entity === 'projects' && action === 'delete') {
      await this.pool.query(`DELETE FROM projects WHERE id=$1`, [payload.id]);
    } else if (entity === 'deployments' && action === 'upsert') {
      await this.pool.query(
        `INSERT INTO deployments (id, project_id, status, commit_sha, public_url, data, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET status=$3, commit_sha=$4, public_url=$5, data=$6`,
        [
          payload.id,
          payload.projectId,
          payload.status,
          payload.commitSha || '',
          payload.publicUrl || '',
          JSON.stringify(payload),
          payload.createdAt,
        ]
      );
    } else if (entity === 'envVars' && action === 'upsert') {
      await this.pool.query(
        `INSERT INTO env_vars (id, project_id, key, encrypted_value, environment, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET encrypted_value=$4, environment=$5, updated_at=$6`,
        [payload.id, payload.projectId, payload.key, payload.encryptedValue, payload.environment || 'production', payload.updatedAt]
      );
    } else if (entity === 'envVars' && action === 'delete') {
      await this.pool.query(`DELETE FROM env_vars WHERE id=$1`, [payload.id]);
    } else if (entity === 'auditLogs' && action === 'insert') {
      await this.pool.query(
        `INSERT INTO audit_logs (id, user_id, action, details, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [payload.id, payload.userId || null, payload.action, JSON.stringify(payload.details || {}), payload.createdAt]
      );
    }
  }

  // --- Users ---
  findUserByEmail(email) {
    return this.state.users.find((u) => u.email.toLowerCase() === String(email).toLowerCase());
  }
  findUserById(id) {
    return this.state.users.find((u) => u.id === id);
  }
  listUsers() {
    return this.state.users.map(({ passwordHash, ...safe }) => safe);
  }
  saveUser(user) {
    const idx = this.state.users.findIndex((u) => u.id === user.id);
    if (idx >= 0) this.state.users[idx] = user;
    else this.state.users.push(user);
    this._persistLocal();
    this._enqueueSync('users', 'upsert', user);
    return user;
  }

  // --- Projects ---
  listProjectsByUser(userId) {
    return this.state.projects.filter((p) => p.userId === userId);
  }
  listAllProjects() {
    return this.state.projects;
  }
  findProjectById(id) {
    return this.state.projects.find((p) => p.id === id);
  }
  findProjectBySlug(slug) {
    return this.state.projects.find((p) => p.slug === slug);
  }
  saveProject(project) {
    project.updatedAt = new Date().toISOString();
    const idx = this.state.projects.findIndex((p) => p.id === project.id);
    if (idx >= 0) this.state.projects[idx] = project;
    else this.state.projects.push(project);
    this._persistLocal();
    this._enqueueSync('projects', 'upsert', project);
    return project;
  }
  deleteProject(id) {
    this.state.projects = this.state.projects.filter((p) => p.id !== id);
    this.state.deployments = this.state.deployments.filter((d) => d.projectId !== id);
    this.state.envVars = this.state.envVars.filter((e) => e.projectId !== id);
    this._persistLocal();
    this._enqueueSync('projects', 'delete', { id });
  }

  // --- Deployments ---
  listDeploymentsByProject(projectId) {
    return this.state.deployments
      .filter((d) => d.projectId === projectId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }
  findDeploymentById(id) {
    return this.state.deployments.find((d) => d.id === id);
  }
  saveDeployment(dep, immediate = true) {
    const idx = this.state.deployments.findIndex((d) => d.id === dep.id);
    if (idx >= 0) this.state.deployments[idx] = dep;
    else this.state.deployments.push(dep);

    if (immediate) {
      const pending = this._deploymentFlushTimers.get(dep.id);
      if (pending) {
        clearTimeout(pending);
        this._deploymentFlushTimers.delete(dep.id);
      }
      this._persistLocal();
      this._enqueueSync('deployments', 'upsert', dep);
    } else if (!this._deploymentFlushTimers.has(dep.id)) {
      const timer = setTimeout(() => {
        this._deploymentFlushTimers.delete(dep.id);
        this._persistLocal();
        this._enqueueSync('deployments', 'upsert', dep);
      }, 400);
      if (timer.unref) timer.unref();
      this._deploymentFlushTimers.set(dep.id, timer);
    }
    return dep;
  }

  // --- Env Vars ---
  listEnvVarsByProject(projectId) {
    return this.state.envVars.filter((e) => e.projectId === projectId);
  }
  saveEnvVar(envVar) {
    const idx = this.state.envVars.findIndex(
      (e) => e.id === envVar.id || (e.projectId === envVar.projectId && e.key === envVar.key && e.environment === envVar.environment)
    );
    if (idx >= 0) {
      envVar.id = this.state.envVars[idx].id;
      this.state.envVars[idx] = envVar;
    } else {
      this.state.envVars.push(envVar);
    }
    this._persistLocal();
    this._enqueueSync('envVars', 'upsert', envVar);
    return envVar;
  }
  deleteEnvVar(id) {
    this.state.envVars = this.state.envVars.filter((e) => e.id !== id);
    this._persistLocal();
    this._enqueueSync('envVars', 'delete', { id });
  }

  // --- Approved Repos ---
  listApprovedRepos() {
    return this.state.approvedRepos || [];
  }
  addApprovedRepo(repo) {
    this.state.approvedRepos = this.state.approvedRepos || [];
    this.state.approvedRepos.push(repo);
    this._persistLocal();
    return repo;
  }
  removeApprovedRepo(id) {
    this.state.approvedRepos = (this.state.approvedRepos || []).filter((r) => r.id !== id);
    this._persistLocal();
  }

  // --- Audit Logs ---
  addAuditLog(userId, action, details = {}) {
    const entry = {
      id: crypto.randomUUID(),
      userId,
      action,
      details,
      createdAt: new Date().toISOString(),
    };
    this.state.auditLogs = this.state.auditLogs || [];
    this.state.auditLogs.unshift(entry);
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 500);
    }
    this._persistLocal();
    this._enqueueSync('auditLogs', 'insert', entry);
    return entry;
  }
  listAuditLogs(limit = 100) {
    return (this.state.auditLogs || []).slice(0, limit);
  }

  getSyncStatus() {
    return {
      ...this.state.syncStatus,
      pendingEvents: this._countPendingQueue(),
    };
  }
}

module.exports = new HybridStore();
