import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, Shield, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { Project, User } from '../types';
import { StatusBadge } from '../components/StatusBadge';

interface AdminOverview {
  users: User[];
  projects: Project[];
  approvedRepos: { id: string; repoUrl: string; note: string; createdAt: string }[];
  auditLogs: { id: string; userId: string; action: string; createdAt: string }[];
  prototypeRestrictRepos: boolean;
  database: { postgresConnected: boolean; pendingEvents: number; lastSyncAt: string | null };
}

export function AdminPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [repoUrl, setRepoUrl] = useState('');
  const [note, setNote] = useState('');

  const load = async () => {
    const res = await api.get<AdminOverview>('/admin/overview');
    setData(res.data);
  };

  useEffect(() => {
    load();
  }, []);

  const handleAddRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoUrl.trim()) return;
    await api.post('/admin/approved-repos', { repoUrl, note });
    setRepoUrl('');
    setNote('');
    await load();
  };

  const handleRemoveRepo = async (id: string) => {
    await api.delete(`/admin/approved-repos/${id}`);
    await load();
  };

  const handleSyncDb = async () => {
    await api.post('/admin/sync-db');
    await load();
  };

  if (!data) return <div className="text-sm text-zinc-400">Loading admin console...</div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Shield className="h-6 w-6 text-emerald-400" />
          <div>
            <h1 className="text-2xl font-bold text-white">Admin Console</h1>
            <p className="text-sm text-zinc-400">
              Platform users, approved repositories, audit logs, and PostgreSQL sync.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSyncDb}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Sync Postgres ({data.database.pendingEvents} pending)
        </button>
      </div>

      {/* Approved Repos Allowlist */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Approved Repositories Allowlist</h2>
          <span className="text-xs text-zinc-400">
            Prototype restriction: {data.prototypeRestrictRepos ? 'ENFORCED' : 'OPEN (HTTPS GitHub)'}
          </span>
        </div>

        <form onSubmit={handleAddRepo} className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            required
            placeholder="https://github.com/owner/repo"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
          />
          <input
            type="text"
            placeholder="Note (e.g. Trusted tester)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="sm:w-56 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Approve
          </button>
        </form>

        <div className="divide-y divide-zinc-800 text-xs">
          {data.approvedRepos.map((r) => (
            <div key={r.id} className="py-2 flex items-center justify-between">
              <div>
                <span className="font-mono text-zinc-200">{r.repoUrl}</span>
                {r.note && <span className="ml-2 text-zinc-500">({r.note})</span>}
              </div>
              <button
                type="button"
                onClick={() => handleRemoveRepo(r.id)}
                className="text-zinc-500 hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* All Projects & Users */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">All Projects ({data.projects.length})</h2>
          <div className="divide-y divide-zinc-800 text-xs">
            {data.projects.map((p) => (
              <div key={p.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <div className="font-medium text-zinc-200">{p.name}</div>
                  <div className="text-zinc-500">{p.repoUrl}</div>
                </div>
                <StatusBadge status={p.status} />
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Platform Users ({data.users.length})</h2>
          <div className="divide-y divide-zinc-800 text-xs">
            {data.users.map((u) => (
              <div key={u.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <div className="font-medium text-zinc-200">{u.name}</div>
                  <div className="text-zinc-500">{u.email}</div>
                </div>
                <span className="uppercase text-[11px] rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                  {u.role}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
