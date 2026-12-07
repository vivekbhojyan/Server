import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Plus, Rocket, ShieldCheck, Sparkles, Trash2, XCircle } from 'lucide-react';
import { api } from '../api/client';
import type { PreflightReport } from '../types';

interface EnvPair {
  key: string;
  value: string;
}

export function NewProjectPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [repoUrl, setRepoUrl] = useState(searchParams.get('repo') || '');
  const [branch, setBranch] = useState(searchParams.get('branch') || 'main');
  const [name, setName] = useState('');
  const [rootDirectory, setRootDirectory] = useState('.');
  const [framework, setFramework] = useState('auto');
  const [nodeVersion, setNodeVersion] = useState('20.x');
  const [pythonVersion, setPythonVersion] = useState('3.11');
  const [packageManager, setPackageManager] = useState('npm');
  const [installCommand, setInstallCommand] = useState('npm install');
  const [buildCommand, setBuildCommand] = useState('npm run build');
  const [outputDirectory, setOutputDirectory] = useState('dist');
  const [startCommand, setStartCommand] = useState('');
  const [port, setPort] = useState('');
  const [environment, setEnvironment] = useState('production');
  const [customDomain, setCustomDomain] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [envVars, setEnvVars] = useState<EnvPair[]>([]);

  const [detecting, setDetecting] = useState(false);
  const [detectedLabel, setDetectedLabel] = useState('');
  const [detectionReason, setDetectionReason] = useState('');
  const [detectionWarning, setDetectionWarning] = useState('');
  const [preflight, setPreflight] = useState<PreflightReport | null>(null);
  const [checkingPreflight, setCheckingPreflight] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isPythonFramework = ['python', 'python-worker', 'fastapi', 'flask', 'django', 'streamlit', 'gradio'].includes(framework);

  const handleAutoDetect = async () => {
    if (!repoUrl.trim()) {
      setError('Enter a GitHub repository URL first.');
      return;
    }
    setError('');
    setDetectionWarning('');
    setDetectionReason('');
    setDetecting(true);
    try {
      const res = await api.post('/projects/detect', { repoUrl, branch, githubToken });
      const d = res.data;
      if (!name && d.suggestedName) setName(d.suggestedName);
      setFramework(d.framework || 'other');
      setPackageManager(d.packageManager || (d.language === 'python' ? 'pip' : 'npm'));
      if (d.language === 'python' && d.runtimeVersion) {
        setPythonVersion(d.runtimeVersion);
      } else if (d.runtimeVersion) {
        setNodeVersion(d.runtimeVersion);
      }
      setInstallCommand(d.installCommand ?? '');
      setBuildCommand(d.buildCommand ?? '');
      setOutputDirectory(d.outputDirectory ?? '');
      setStartCommand(d.startCommand ?? '');
      const conf = d.confidence ? ` (${d.confidence}% confidence)` : '';
      setDetectedLabel(`${d.label || d.framework}${conf}`);
      if (d.detectionReason) setDetectionReason(d.detectionReason);
      if (d.detected === false || (d.warnings && d.warnings.length > 0)) {
        setDetectionWarning(
          (d.warnings && d.warnings.join(' ')) ||
            'Automatic detection could not determine the exact framework. Please review and configure commands manually.'
        );
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not inspect repository.');
    } finally {
      setDetecting(false);
    }
  };

  const handlePreflight = async () => {
    if (!repoUrl.trim()) {
      setError('Enter a GitHub repository URL first.');
      return;
    }
    setError('');
    setCheckingPreflight(true);
    try {
      const res = await api.post<PreflightReport>('/projects/preflight', {
        repoUrl: repoUrl.trim(),
        branch: branch.trim(),
        installCommand: installCommand.trim(),
        buildCommand: buildCommand.trim(),
        startCommand: startCommand.trim(),
        port: port ? Number(port) : null,
        githubToken: githubToken.trim(),
      });
      setPreflight(res.data);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Preflight check failed.');
    } finally {
      setCheckingPreflight(false);
    }
  };

  const addEnvRow = () => setEnvVars((prev) => [...prev, { key: '', value: '' }]);
  const removeEnvRow = (idx: number) => setEnvVars((prev) => prev.filter((_, i) => i !== idx));
  const updateEnvRow = (idx: number, field: 'key' | 'value', val: string) => {
    setEnvVars((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const cleanEnv = envVars.filter((v) => v.key.trim().length > 0);
      const res = await api.post('/projects', {
        name: name.trim(),
        repoUrl: repoUrl.trim(),
        branch: branch.trim(),
        rootDirectory: rootDirectory.trim() || '.',
        framework,
        nodeVersion,
        pythonVersion,
        packageManager,
        installCommand: installCommand.trim(),
        buildCommand: buildCommand.trim(),
        outputDirectory: outputDirectory.trim(),
        startCommand: startCommand.trim(),
        port: port ? Number(port) : null,
        environment,
        customDomain: customDomain.trim(),
        githubToken: githubToken.trim(),
        envVars: cleanEnv,
        deployNow: true,
      });

      const deploymentId = res.data.deployment?.id;
      const projectId = res.data.project?.id;
      if (deploymentId) {
        navigate(`/deployments/${deploymentId}`);
      } else if (projectId) {
        navigate(`/projects/${projectId}`);
      }
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to start deployment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 id="deploy-form-heading" className="text-2xl font-bold text-white">
          Create &amp; Deploy Project
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Enter your GitHub repository and build settings. Your Redmi 9i will clone, build, and publish it automatically.
        </p>
      </div>

      {error && (
        <div role="alert" aria-live="polite" className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} aria-labelledby="deploy-form-heading" className="space-y-6">
        {/* Source Repository */}
        <fieldset className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
          <legend className="px-2 text-sm font-semibold text-emerald-300">Source Repository</legend>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="repoUrl" className="text-sm font-medium text-zinc-200">
              GitHub Repository URL <span aria-hidden="true" className="text-emerald-400">*</span>
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="repoUrl"
                name="repoUrl"
                type="url"
                required
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="https://github.com/username/repository"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
              />
              <button
                type="button"
                onClick={handleAutoDetect}
                disabled={detecting}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                {detecting ? 'Detecting...' : 'Auto-Detect'}
              </button>
            </div>
            {detectedLabel && (
              <p className="text-xs text-emerald-400">
                Detected preset: <strong>{detectedLabel}</strong>
                {detectionReason ? ` — ${detectionReason}` : ''}
              </p>
            )}
            {detectionWarning && (
              <p className="text-xs text-amber-300">{detectionWarning}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="projectName" className="text-sm font-medium text-zinc-200">
                Project Name <span aria-hidden="true" className="text-emerald-400">*</span>
              </label>
              <input
                id="projectName"
                name="name"
                type="text"
                required
                placeholder="my-web-app"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="branch" className="text-sm font-medium text-zinc-200">
                Git Branch <span aria-hidden="true" className="text-emerald-400">*</span>
              </label>
              <input
                id="branch"
                name="branch"
                type="text"
                required
                autoCorrect="off"
                autoCapitalize="none"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="rootDirectory" className="text-sm font-medium text-zinc-200">
                Root Directory
              </label>
              <input
                id="rootDirectory"
                name="rootDirectory"
                type="text"
                value={rootDirectory}
                onChange={(e) => setRootDirectory(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
              />
            </div>
          </div>
        </fieldset>

        {/* Build & Runtime Configuration */}
        <fieldset className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
          <legend className="px-2 text-sm font-semibold text-emerald-300">Build &amp; Runtime Configuration</legend>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="framework" className="text-sm font-medium text-zinc-200">
                Framework Preset
              </label>
              <select
                id="framework"
                name="framework"
                value={framework}
                onChange={(e) => setFramework(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              >
                <option value="auto">Auto-Detect</option>
                <option value="vite">Vite / React / Vue / Svelte</option>
                <option value="cra">Create React App</option>
                <option value="nextjs">Next.js</option>
                <option value="nuxt">Nuxt</option>
                <option value="angular">Angular</option>
                <option value="sveltekit">SvelteKit</option>
                <option value="astro">Astro</option>
                <option value="nodejs">Node.js / Express</option>
                <option value="nestjs">NestJS</option>
                <option value="python">Python (Custom)</option>
                <option value="fastapi">Python FastAPI</option>
                <option value="flask">Python Flask</option>
                <option value="django">Python Django</option>
                <option value="streamlit">Python Streamlit</option>
                <option value="gradio">Python Gradio</option>
                <option value="python-worker">Python Worker / Background</option>
                <option value="go">Go</option>
                <option value="rust">Rust</option>
                <option value="spring-boot">Java Spring Boot</option>
                <option value="laravel">PHP / Laravel</option>
                <option value="rails">Ruby on Rails</option>
                <option value="dotnet">.NET / ASP.NET Core</option>
                <option value="docker">Docker</option>
                <option value="static">Static HTML</option>
                <option value="other">Custom</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="packageManager" className="text-sm font-medium text-zinc-200">
                Package Manager
              </label>
              <select
                id="packageManager"
                name="packageManager"
                value={packageManager}
                onChange={(e) => setPackageManager(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              >
                <option value="npm">npm</option>
                <option value="pnpm">pnpm</option>
                <option value="yarn">yarn</option>
                <option value="bun">bun</option>
                <option value="pip">pip (Python)</option>
                <option value="poetry">Poetry (Python)</option>
                <option value="uv">uv (Python)</option>
                <option value="pipenv">Pipenv (Python)</option>
                <option value="go">go</option>
                <option value="cargo">cargo</option>
                <option value="composer">composer</option>
                <option value="bundler">bundler</option>
                <option value="none">None</option>
              </select>
            </div>

            {isPythonFramework ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pythonVersion" className="text-sm font-medium text-zinc-200">
                  Python Version
                </label>
                <select
                  id="pythonVersion"
                  name="pythonVersion"
                  value={pythonVersion}
                  onChange={(e) => setPythonVersion(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                >
                  <option value="3.12">3.12</option>
                  <option value="3.11">3.11</option>
                  <option value="3.10">3.10</option>
                  <option value="3.9">3.9</option>
                </select>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="nodeVersion" className="text-sm font-medium text-zinc-200">
                  Node.js Version
                </label>
                <select
                  id="nodeVersion"
                  name="nodeVersion"
                  value={nodeVersion}
                  onChange={(e) => setNodeVersion(e.target.value)}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                >
                  <option value="22.x">22.x (LTS)</option>
                  <option value="20.x">20.x (LTS)</option>
                  <option value="18.x">18.x</option>
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="installCommand" className="text-sm font-medium text-zinc-200">
                Install Command
              </label>
              <input
                id="installCommand"
                name="installCommand"
                type="text"
                placeholder="npm install (leave blank to skip)"
                value={installCommand}
                onChange={(e) => setInstallCommand(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm font-mono text-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="buildCommand" className="text-sm font-medium text-zinc-200">
                Build Command
              </label>
              <input
                id="buildCommand"
                name="buildCommand"
                type="text"
                placeholder="npm run build (leave blank for static)"
                value={buildCommand}
                onChange={(e) => setBuildCommand(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm font-mono text-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="outputDirectory" className="text-sm font-medium text-zinc-200">
                Output Directory
              </label>
              <input
                id="outputDirectory"
                name="outputDirectory"
                type="text"
                placeholder="dist"
                value={outputDirectory}
                onChange={(e) => setOutputDirectory(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm font-mono text-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="startCommand" className="text-sm font-medium text-zinc-200">
                Start Command (Node/SSR apps)
              </label>
              <input
                id="startCommand"
                name="startCommand"
                type="text"
                placeholder="Leave blank for static/Vite SPA"
                value={startCommand}
                onChange={(e) => setStartCommand(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm font-mono text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="port" className="text-sm font-medium text-zinc-200">
                App Port (Optional)
              </label>
              <input
                id="port"
                name="port"
                type="text"
                inputMode="numeric"
                placeholder="Auto (4100-4999)"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="environment" className="text-sm font-medium text-zinc-200">
                Deployment Environment
              </label>
              <select
                id="environment"
                name="environment"
                value={environment}
                onChange={(e) => setEnvironment(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
              >
                <option value="production">Production</option>
                <option value="preview">Preview</option>
                <option value="staging">Staging</option>
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="customDomain" className="text-sm font-medium text-zinc-200">
                Custom Domain (Optional)
              </label>
              <input
                id="customDomain"
                name="customDomain"
                type="text"
                placeholder="app.example.com"
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
              />
            </div>
          </div>
        </fieldset>

        {/* Environment Variables */}
        <fieldset className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
          <legend className="px-2 text-sm font-semibold text-emerald-300">Environment Variables</legend>
          <p className="text-xs text-zinc-400">
            Encrypted at rest with AES-256-GCM on your Redmi 9i and automatically redacted from build logs.
          </p>

          {envVars.map((row, idx) => (
            <div key={idx} className="flex flex-col sm:flex-row gap-2 items-start sm:items-center">
              <input
                type="text"
                aria-label={`Environment variable key ${idx + 1}`}
                placeholder="KEY_NAME"
                value={row.key}
                onChange={(e) => updateEnvRow(idx, 'key', e.target.value.toUpperCase())}
                className="w-full sm:w-56 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
              />
              <input
                type="password"
                aria-label={`Environment variable value ${idx + 1}`}
                placeholder="Value"
                value={row.value}
                onChange={(e) => updateEnvRow(idx, 'value', e.target.value)}
                className="w-full flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-mono text-white"
              />
              <button
                type="button"
                onClick={() => removeEnvRow(idx)}
                aria-label="Remove variable"
                className="rounded-lg border border-zinc-800 p-2 text-zinc-400 hover:text-red-400 hover:border-red-500/40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}

          <button
            type="button"
            onClick={addEnvRow}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Variable
          </button>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="githubToken" className="text-sm font-medium text-zinc-200">
              Private Repository Token (Optional PAT)
            </label>
            <input
              id="githubToken"
              name="githubToken"
              type="password"
              autoComplete="off"
              placeholder="ghp_... (only needed for private GitHub repositories)"
              value={githubToken}
              onChange={(e) => setGithubToken(e.target.value)}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm font-mono text-white"
            />
          </div>
        </fieldset>

        {preflight && (
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Preflight Report</h2>
              <span className={`text-xs font-semibold ${preflight.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                {preflight.ok ? 'Ready to Deploy' : 'Blocked'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {preflight.checks.map((c) => (
                <div key={c.name} className="flex items-center gap-2 rounded-lg bg-zinc-950/70 px-3 py-2 border border-zinc-800/80">
                  {c.status === 'pass' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  ) : c.status === 'warn' ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-red-400 shrink-0" />
                  )}
                  <span className="text-zinc-200 font-medium">{c.name}:</span>
                  <span className="text-zinc-400 truncate">{c.detail}</span>
                </div>
              ))}
            </div>
            {preflight.warnings.length > 0 && (
              <div className="text-xs text-amber-300 space-y-1">
                {preflight.warnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={handlePreflight}
            disabled={checkingPreflight}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-5 py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-60"
          >
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            {checkingPreflight ? 'Checking...' : 'Run Preflight'}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60 transition-colors"
          >
            <Rocket className="h-4 w-4" />
            {submitting ? 'Starting Deployment...' : 'Deploy Project'}
          </button>
        </div>
      </form>
    </div>
  );
}
