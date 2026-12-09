import React, { useEffect, useState } from 'react';
import { Activity, Database, HardDrive, RefreshCw, Smartphone } from 'lucide-react';
import { api } from '../api/client';
import type { SystemMetrics } from '../types';

export function MonitoringPage() {
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get<SystemMetrics>('/system/metrics');
      setMetrics(res.data);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not load Redmi 9i telemetry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);

  if (loading && !metrics) {
    return <div className="text-sm text-zinc-400">Loading Redmi 9i telemetry...</div>;
  }
  if (error && !metrics) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-300 flex items-center justify-between gap-4">
        <span>{error}</span>
        <button
          type="button"
          onClick={load}
          className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-medium hover:bg-red-500/20"
        >
          Retry
        </button>
      </div>
    );
  }
  if (!metrics) return null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Resource Monitoring</h1>
          <p className="text-sm text-zinc-400">Live hardware, storage, and Cloudflare Named Tunnel telemetry.</p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <Smartphone className="h-4 w-4 text-emerald-400" />
            Host Device
          </div>
          <div className="mt-2 text-lg font-bold text-white">{metrics.device.hostname}</div>
          <div className="text-xs text-zinc-500 mt-1">{metrics.device.platform} • Node {metrics.device.nodeVersion}</div>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <Activity className="h-4 w-4 text-amber-400" />
            Memory Usage
          </div>
          <div className="mt-2 text-lg font-bold text-white">{metrics.device.memory.percentUsed}%</div>
          <div className="text-xs text-zinc-500 mt-1">
            {metrics.device.memory.usedMb} MB / {metrics.device.memory.totalMb} MB
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <HardDrive className="h-4 w-4 text-sky-400" />
            Workspaces Storage
          </div>
          <div className="mt-2 text-lg font-bold text-white">{metrics.device.storage.workspacesMb} MB</div>
          <div className="text-xs text-zinc-500 mt-1">Quota: {metrics.device.storage.quotaPerProjectMb} MB/project</div>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <Database className="h-4 w-4 text-purple-400" />
            DB Sync Status
          </div>
          <div className="mt-2 text-lg font-bold text-white">
            {metrics.database.postgresConnected ? 'Postgres Synced' : 'Local Phone Store'}
          </div>
          <div className="text-xs text-zinc-500 mt-1">Pending sync events: {metrics.database.pendingEvents}</div>
        </div>
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">
            Cloudflare Named Tunnel Ingress ({metrics.runtime.cloudflareTunnelName})
          </h2>
          <span className="text-xs text-zinc-400">
            Running apps: {metrics.runtime.runningApps} / {metrics.runtime.totalProjects}
          </span>
        </div>
        <pre className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-xs font-mono text-zinc-300 overflow-x-auto">
          {metrics.tunnelConfigYaml}
        </pre>
      </div>
    </div>
  );
}
