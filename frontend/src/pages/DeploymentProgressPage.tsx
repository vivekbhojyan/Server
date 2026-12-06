import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Circle, ExternalLink, Loader2, SkipForward, XCircle } from 'lucide-react';
import { api, getSseUrl } from '../api/client';
import type { Deployment } from '../types';
import { StatusBadge } from '../components/StatusBadge';

export function DeploymentProgressPage() {
  const { id } = useParams<{ id: string }>();
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!id) return;

    api.get<{ deployment: Deployment }>(`/deployments/${id}`).then((res) => {
      setDeployment(res.data.deployment);
      setLogs(res.data.deployment.logs || []);
    });

    const es = new EventSource(getSseUrl(`/deployments/${id}/stream`));

    es.addEventListener('snapshot', (e) => {
      const data: Deployment = JSON.parse(e.data);
      setDeployment(data);
      setLogs(data.logs || []);
    });

    es.addEventListener('step', (e) => {
      const data = JSON.parse(e.data);
      setDeployment((prev) => (prev ? { ...prev, steps: data.steps } : prev));
    });

    es.addEventListener('log', (e) => {
      const data = JSON.parse(e.data);
      setLogs((prev) => [...prev, data.line]);
    });

    es.addEventListener('completed', (e) => {
      const data = JSON.parse(e.data);
      setDeployment((prev) =>
        prev
          ? {
              ...prev,
              status: 'live',
              publicUrl: data.publicUrl,
              port: data.port,
              durationMs: data.durationMs,
            }
          : prev
      );
      es.close();
    });

    es.addEventListener('failed', (e) => {
      const data = JSON.parse(e.data);
      setDeployment((prev) => (prev ? { ...prev, status: 'failed', error: data.error } : prev));
      es.close();
    });

    return () => es.close();
  }, [id]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  if (!deployment) {
    return <div className="text-sm text-zinc-400">Loading deployment stream...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-white">Deployment Progress</h1>
            <StatusBadge status={deployment.status} />
          </div>
          <p className="mt-1 text-xs text-zinc-400 font-mono">ID: {deployment.id}</p>
        </div>

        <div className="flex items-center gap-3">
          {deployment.publicUrl && (
            <a
              href={deployment.publicUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              Open Live App
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          <Link
            to={`/projects/${deployment.projectId}`}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            Project Details
          </Link>
        </div>
      </div>

      {deployment.error && (
        <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300">
          <strong>Deployment Failed:</strong> {deployment.error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Pipeline Steps */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Pipeline Steps</h2>
          <div className="space-y-2.5">
            {deployment.steps.map((step) => (
              <div key={step.name} className="flex items-start gap-2.5 text-sm">
                {step.status === 'done' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 mt-0.5 shrink-0" />
                ) : step.status === 'in_progress' ? (
                  <Loader2 className="h-4 w-4 text-amber-400 animate-spin mt-0.5 shrink-0" />
                ) : step.status === 'skipped' ? (
                  <SkipForward className="h-4 w-4 text-zinc-500 mt-0.5 shrink-0" />
                ) : step.status === 'failed' ? (
                  <XCircle className="h-4 w-4 text-red-400 mt-0.5 shrink-0" />
                ) : (
                  <Circle className="h-4 w-4 text-zinc-600 mt-0.5 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-zinc-200 font-medium">{step.name}</div>
                  {step.detail && <div className="text-xs text-zinc-500 truncate">{step.detail}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Live Build Logs */}
        <div className="lg:col-span-2 rounded-2xl border border-zinc-800 bg-zinc-950 p-4 flex flex-col h-[460px]">
          <div className="text-xs font-semibold text-zinc-400 mb-2 flex items-center justify-between">
            <span>LIVE BUILD LOGS (SSE)</span>
            {deployment.durationMs && (
              <span className="text-emerald-400">{(deployment.durationMs / 1000).toFixed(1)}s</span>
            )}
          </div>
          <div className="flex-1 overflow-y-auto font-mono text-xs text-zinc-300 space-y-1 pr-2">
            {logs.length === 0 ? (
              <div className="text-zinc-600">Waiting for build output...</div>
            ) : (
              logs.map((line, i) => (
                <div key={i} className="whitespace-pre-wrap break-all leading-relaxed">
                  {line}
                </div>
              ))
            )}
            <div ref={logEndRef} />
          </div>
        </div>
      </div>
    </div>
  );
}
