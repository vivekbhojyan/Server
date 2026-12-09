import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  History,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api, getSseUrl } from '../api/client';
import type { Deployment, EnvVar, Project } from '../types';
import { StatusBadge } from '../components/StatusBadge';
import { LogViewer } from '../components/LogViewer';

type Tab = 'overview' | 'logs' | 'env' | 'history' | 'domains' | 'settings';

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>('overview');
  const [project, setProject] = useState<Project | null>(null);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [envVars, setEnvVars] = useState<EnvVar[]>([]);
  const [revealEnv, setRevealEnv] = useState(false);
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvVal, setNewEnvVal] = useState('');
  const [runtimeLogs, setRuntimeLogs] = useState<string[]>([]);
  const [customDomain, setCustomDomain] = useState('');
  const [projectName, setProjectName] = useState('');
  const [branch, setBranch] = useState('');
  const [rootDirectory, setRootDirectory] = useState('.');
  const [framework, setFramework] = useState('auto');
  const [packageManager, setPackageManager] = useState('npm');
  const [installCommand, setInstallCommand] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [outputDirectory, setOutputDirectory] = useState('');
  const [startCommand, setStartCommand] = useState('');
  const [healthCheckPath, setHealthCheckPath] = useState('/');
  const [environment, setEnvironment] = useState('production');
  const [msg, setMsg] = useState('');

  const loadProject = async () => {
    if (!id) return;
    const res = await api.get<{ project: Project; deployments: Deployment[] }>(`/projects/${id}`);
    const p = res.data.project;
    setProject(p);
    setDeployments(res.data.deployments);
    setProjectName(p.name || '');
    setCustomDomain(p.customDomain || '');
    setBranch(p.branch || 'main');
    setRootDirectory(p.rootDirectory || '.');
    setFramework(p.framework || 'auto');
    setPackageManager(p.packageManager || 'npm');
    setInstallCommand(p.installCommand || '');
    setBuildCommand(p.buildCommand || '');
    setOutputDirectory(p.outputDirectory || '.');
    setStartCommand(p.startCommand || '');
    setHealthCheckPath(p.healthCheckPath || '/');
    setEnvironment(p.environment || 'production');
  };

  const loadEnv = async (reveal = revealEnv) => {
    if (!id) return;
    const res = await api.get<{ envVars: EnvVar[] }>(`/projects/${id}/env?reveal=${reveal}`);
    setEnvVars(res.data.envVars);
  };

  useEffect(() => {
    loadProject();
    loadEnv(false);
  }, [id]);

  useEffect(() => {
    if (tab !== 'logs' || !id) return;
    const es = new EventSource(getSseUrl(`/projects/${id}/logs/stream`));
    es.addEventListener('init', (e) => {
      const data = JSON.parse(e.data);
      setRuntimeLogs(data.lines || []);
    });
    es.addEventListener('log', (e) => {
      const data = JSON.parse(e.data);
      setRuntimeLogs((prev) => [...prev.slice(-300), `[${data.ts}] [${data.stream}] ${data.line}`]);
    });
    return () => es.close();
  }, [tab, id]);

  const handleRedeploy = async () => {
    if (!id) return;
    try {
      const res = await api.post<{ deployment: Deployment }>(`/projects/${id}/deploy`);
      navigate(`/deployments/${res.data.deployment.id}`);
    } catch (err: any) {
      setMsg(err?.response?.data?.error || 'Failed to start deployment.');
    }
  };

  const handleStop = async () => {
    if (!id) return;
    try {
      await api.post(`/projects/${id}/stop`);
      await loadProject();
    } catch (err: any) {
      setMsg(err?.response?.data?.error || 'Failed to stop application.');
    }
  };

  const handleRestart = async () => {
    if (!id) return;
    try {
      await api.post(`/projects/${id}/restart`);
      setMsg('Application restarted.');
      await loadProject();
      setTimeout(() => setMsg(''), 3000);
    } catch (err: any) {
      setMsg(err?.response?.data?.error || 'Failed to restart application.');
    }
  };

  const handleDelete = async () => {
    if (!id || !window.confirm('Delete this project, its workspace, and stop its process?')) return;
    await api.delete(`/projects/${id}`);
    navigate('/dashboard');
  };

  const handleAddEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !newEnvKey.trim()) return;
    try {
      await api.put(`/projects/${id}/env`, {
        key: newEnvKey.trim().toUpperCase(),
        value: newEnvVal,
        environment: environment || project?.environment || 'production',
      });
      setNewEnvKey('');
      setNewEnvVal('');
      await loadEnv(revealEnv);
    } catch (err: any) {
      setMsg(err?.response?.data?.error || 'Failed to save environment variable.');
    }
  };

  const handleDeleteEnv = async (envId: string) => {
    if (!id) return;
    try {
      await api.delete(`/projects/${id}/env/${envId}`);
      await loadEnv(revealEnv);
    } catch (err: any) {
      setMsg(err?.response?.data?.error || 'Failed to delete environment variable.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    try {
      await api.patch(`/projects/${id}`, {
        name: projectName,
        branch,
        rootDirectory,
        framework,
        packageManager,
        installCommand,
        buildCommand,
        outputDirectory,
        startCommand,
        healthCheckPath,
        environment,
        customDomain,
      });
      setMsg('Configuration saved. Redeploy or restart to apply changes.');
      await loadProject();
      setTimeout(() => setMsg(''), 3000);
    } catch (err: any) {
      setMsg(err?.response?.data?.error || 'Failed to save configuration.');
    }
  };

  if (!project) {
    return <div className="text-sm text-zinc-400">Loading project...</div>;
  }

  const tabs: { key: Tab; label: string; icon: React.ElementType }[] = [
    { key: 'overview', label: 'Overview', icon: RefreshCw },
    { key: 'logs', label: 'Runtime Logs', icon: Terminal },
    { key: 'env', label: 'Environment Variables', icon: KeyRound },
    { key: 'history', label: 'Deployment History', icon: History },
    { key: 'domains', label: 'Domains', icon: Globe },
    { key: 'settings', label: 'Build Config', icon: Settings2 },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-white">{project.name}</h1>
            <StatusBadge status={project.status} />
          </div>
          <p className="mt-1 text-xs text-zinc-400">{project.repoUrl} • branch: {project.branch}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {project.publicUrl && (
            <a
              href={project.publicUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
            >
              Visit App
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={handleRedeploy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            <Play className="h-3.5 w-3.5" />
            Redeploy
          </button>
          <button
            type="button"
            onClick={handleRestart}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Restart
          </button>
          {project.status === 'live' && (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <Square className="h-3.5 w-3.5" />
              Stop
            </button>
          )}
          <button
            type="button"
            onClick={handleDelete}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-zinc-800 flex flex-wrap gap-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
              tab === t.key
                ? 'border-emerald-400 text-emerald-300'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <t.icon className="h-3.5 w-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {msg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {msg}
        </div>
      )}

      {tab === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-2.5 text-sm">
            <h2 className="font-semibold text-white">Runtime &amp; Network</h2>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Public URL</span>
              <span className="text-emerald-400 font-mono">{project.publicUrl || 'Not deployed'}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Allocated Port</span>
              <span className="text-zinc-200 font-mono">{project.port || '—'}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Process Mode</span>
              <span className="text-zinc-200">{project.process?.mode || 'inactive'}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Process PID</span>
              <span className="text-zinc-200 font-mono">{project.process?.pid || '—'}</span>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-2.5 text-sm">
            <h2 className="font-semibold text-white">Build Summary</h2>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Framework</span>
              <span className="text-zinc-200 uppercase">{project.framework}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Package Manager</span>
              <span className="text-zinc-200">{project.packageManager || 'npm'}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Output Directory</span>
              <span className="text-zinc-200 font-mono">{project.outputDirectory}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Environment</span>
              <span className="text-zinc-200">{project.environment}</span>
            </div>
          </div>
        </div>
      )}

      {tab === 'logs' && (
        <LogViewer
          lines={runtimeLogs}
          title="LIVE RUNTIME LOGS (SSE)"
          emptyText="No runtime log output recorded yet."
          heightClass="h-[420px]"
        />
      )}

      {tab === 'env' && (
        <div className="space-y-4">
          <form onSubmit={handleAddEnv} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              required
              placeholder="ENV_KEY"
              aria-label="New environment variable key"
              value={newEnvKey}
              onChange={(e) => setNewEnvKey(e.target.value.toUpperCase())}
              className="sm:w-52 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
            />
            <input
              type="password"
              required
              placeholder="Secret value"
              aria-label="New environment variable value"
              value={newEnvVal}
              onChange={(e) => setNewEnvVal(e.target.value)}
              className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Save Variable
            </button>
          </form>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Stored Variables</h2>
              <button
                type="button"
                onClick={() => {
                  const next = !revealEnv;
                  setRevealEnv(next);
                  loadEnv(next);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white"
              >
                {revealEnv ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {revealEnv ? 'Hide values' : 'Reveal values'}
              </button>
            </div>
            {envVars.length === 0 ? (
              <p className="text-xs text-zinc-500">No environment variables configured.</p>
            ) : (
              <div className="divide-y divide-zinc-800">
                {envVars.map((v) => (
                  <div key={v.id} className="py-2.5 flex items-center justify-between gap-4 text-xs font-mono">
                    <span className="text-emerald-300 font-semibold">{v.key}</span>
                    <span className="text-zinc-400 truncate flex-1">{v.value}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteEnv(v.id)}
                      className="text-zinc-500 hover:text-red-400"
                      aria-label={`Delete ${v.key}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 divide-y divide-zinc-800">
          {deployments.length === 0 ? (
            <div className="p-6 text-sm text-zinc-400">No deployments yet.</div>
          ) : (
            deployments.map((d) => (
              <div key={d.id} className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5">
                    <StatusBadge status={d.status} />
                    <span className="text-xs font-mono text-zinc-300">{d.commitSha || 'HEAD'}</span>
                    <span className="text-xs text-zinc-400 truncate max-w-md">{d.commitMessage}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-zinc-500">
                    {new Date(d.createdAt).toLocaleString()} {d.durationMs ? `• ${(d.durationMs / 1000).toFixed(1)}s` : ''}
                  </div>
                </div>
                <Link
                  to={`/deployments/${d.id}`}
                  className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  View Logs
                </Link>
              </div>
            ))
          )}
        </div>
      )}

      {(tab === 'domains' || tab === 'settings') && (
        <form onSubmit={handleSaveSettings} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4 max-w-2xl">
          {tab === 'domains' ? (
            <>
              <h2 className="text-sm font-semibold text-white">Domain Management</h2>
              <p className="text-xs text-zinc-400">
                Default URL: <span className="font-mono text-emerald-400">{project.publicUrl || 'Pending deploy'}</span>
              </p>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="customDomainEdit" className="text-xs font-medium text-zinc-300">
                  Custom Domain (CNAME to your Cloudflare Named Tunnel)
                </label>
                <input
                  id="customDomainEdit"
                  name="customDomain"
                  type="text"
                  autoComplete="off"
                  data-lpignore="true"
                  placeholder="app.vivekbhojyan.dpdns.org"
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
                />
              </div>
            </>
          ) : (
            <>
              <h2 className="text-sm font-semibold text-white">Build, Runtime &amp; Branch Configuration</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editName" className="text-xs text-zinc-300">Project Name</label>
                  <input
                    id="editName"
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editBranch" className="text-xs text-zinc-300">Git Branch</label>
                  <input
                    id="editBranch"
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editRoot" className="text-xs text-zinc-300">Root Directory</label>
                  <input
                    id="editRoot"
                    type="text"
                    placeholder="."
                    value={rootDirectory}
                    onChange={(e) => setRootDirectory(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editFramework" className="text-xs text-zinc-300">Framework / Runtime</label>
                  <select
                    id="editFramework"
                    value={framework}
                    onChange={(e) => setFramework(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="auto">Auto-detect</option>
                    <option value="react-vite">React + Vite</option>
                    <option value="nextjs">Next.js</option>
                    <option value="express">Node / Express</option>
                    <option value="fastapi">Python FastAPI</option>
                    <option value="flask">Python Flask</option>
                    <option value="django">Python Django</option>
                    <option value="streamlit">Python Streamlit</option>
                    <option value="gradio">Python Gradio</option>
                    <option value="python">Python (Generic)</option>
                    <option value="static">Static HTML</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editPm" className="text-xs text-zinc-300">Package Manager</label>
                  <select
                    id="editPm"
                    value={packageManager}
                    onChange={(e) => setPackageManager(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="npm">npm</option>
                    <option value="pnpm">pnpm</option>
                    <option value="yarn">yarn</option>
                    <option value="pip">pip (Python)</option>
                    <option value="poetry">poetry (Python)</option>
                    <option value="uv">uv (Python)</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editEnvType" className="text-xs text-zinc-300">Environment</label>
                  <select
                    id="editEnvType"
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="production">production</option>
                    <option value="staging">staging</option>
                    <option value="preview">preview</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <label htmlFor="editInstall" className="text-xs text-zinc-300">Install Command</label>
                  <input
                    id="editInstall"
                    type="text"
                    placeholder="npm install or pip install -r requirements.txt"
                    value={installCommand}
                    onChange={(e) => setInstallCommand(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editBuild" className="text-xs text-zinc-300">Build Command</label>
                  <input
                    id="editBuild"
                    type="text"
                    placeholder="npm run build (leave blank if none)"
                    value={buildCommand}
                    onChange={(e) => setBuildCommand(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editOut" className="text-xs text-zinc-300">Output Directory</label>
                  <input
                    id="editOut"
                    type="text"
                    placeholder="dist or ."
                    value={outputDirectory}
                    onChange={(e) => setOutputDirectory(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editStart" className="text-xs text-zinc-300">Start Command</label>
                  <input
                    id="editStart"
                    type="text"
                    placeholder="node index.js or streamlit run app.py --server.port $PORT"
                    value={startCommand}
                    onChange={(e) => setStartCommand(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="editHealth" className="text-xs text-zinc-300">Health Check Path</label>
                  <input
                    id="editHealth"
                    type="text"
                    placeholder="/ or /_stcore/health"
                    value={healthCheckPath}
                    onChange={(e) => setHealthCheckPath(e.target.value)}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
              </div>
              <div className="pt-2 border-t border-zinc-800 flex items-center justify-between text-xs text-zinc-400">
                <span>Need to edit secrets or API keys?</span>
                <button
                  type="button"
                  onClick={() => setTab('env')}
                  className="text-emerald-400 hover:underline font-medium"
                >
                  Manage Environment Variables ({envVars.length}) →
                </button>
              </div>
            </>
          )}
          <button
            type="submit"
            className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            Save Changes
          </button>
        </form>
      )}
    </div>
  );
}
