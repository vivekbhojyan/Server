export interface User {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  githubUsername?: string;
  createdAt: string;
}

export interface ProcessInfo {
  running: boolean;
  pid: number | null;
  port: number | null;
  mode: string | null;
  startedAt: string | null;
}

export interface Project {
  id: string;
  userId: string;
  name: string;
  slug: string;
  repoUrl: string;
  branch: string;
  rootDirectory: string;
  framework: string;
  nodeVersion: string;
  pythonVersion?: string;
  packageManager: string;
  installCommand: string | null;
  buildCommand: string | null;
  outputDirectory: string;
  startCommand: string | null;
  healthCheckPath?: string;
  port: number | null;
  environment: string;
  customDomain: string;
  status: 'created' | 'building' | 'live' | 'failed' | 'stopped';
  publicUrl: string;
  lastDeploymentId: string | null;
  createdAt: string;
  updatedAt: string;
  process?: ProcessInfo;
}

export interface DeploymentStep {
  name: string;
  state?: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed';
  detail?: string;
  startedAt?: string;
  endedAt?: string | null;
  durationMs?: number;
  updatedAt?: string;
}

export interface StructuredError {
  code: string;
  stage: string;
  message: string;
  cause?: string;
  logExcerpt?: string[];
  nextStep?: string;
}

export interface Deployment {
  id: string;
  projectId: string;
  userId: string;
  status: string;
  currentStage?: string;
  branch: string;
  commitSha: string;
  commitMessage: string;
  steps: DeploymentStep[];
  logs: string[];
  publicUrl: string;
  port: number | null;
  error: string | null;
  structuredError?: StructuredError | null;
  durationMs?: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface PreflightReport {
  ok: boolean;
  blockers: string[];
  warnings: string[];
  checks: { name: string; status: 'pass' | 'warn' | 'fail'; detail: string }[];
  detection: {
    framework: string;
    label: string;
    language?: string;
    domain?: string;
    confidence?: number;
    runtime?: string;
    packageManager?: string;
    installCommand?: string;
    buildCommand?: string;
    startCommand?: string;
    outputDirectory?: string;
    healthCheckPath?: string;
    termuxCompatibility?: {
      compatible: boolean;
      level: 'full' | 'partial' | 'unsupported';
      notes: string[];
    };
    services?: { name: string; rootDirectory: string; label: string }[];
  } | null;
}

export interface EnvVar {
  id: string;
  key: string;
  value: string;
  masked: boolean;
  environment: string;
  updatedAt: string;
}

export interface SystemMetrics {
  device: {
    hostname: string;
    platform: string;
    nodeVersion: string;
    uptimeSeconds: number;
    loadAvg: number[];
    cpus: number;
    memory: {
      totalMb: number;
      usedMb: number;
      freeMb: number;
      percentUsed: number;
    };
    storage: {
      workspacesMb: number;
      quotaPerProjectMb: number;
    };
  };
  runtime: {
    runningApps: number;
    totalProjects: number;
    pm2Available: boolean;
    portRange: string;
    publicUrlMode: string;
    baseDomain: string;
    cloudflareTunnelName: string;
  };
  database: {
    postgresConfigured: boolean;
    postgresConnected: boolean;
    lastSyncAt: string | null;
    pendingEvents: number;
    lastError: string | null;
  };
  tunnelConfigYaml: string;
}
