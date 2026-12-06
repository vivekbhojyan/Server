import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, GitBranch, Plus, RefreshCw, Rocket, Search } from 'lucide-react';
import { api } from '../api/client';
import type { Project } from '../types';
import { StatusBadge } from '../components/StatusBadge';

export function DashboardPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get<{ projects: Project[] }>('/projects');
      setProjects(res.data.projects);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = projects.filter(
    (p) =>
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      p.repoUrl.toLowerCase().includes(query.toLowerCase()) ||
      p.framework.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Your Projects</h1>
          <p className="text-sm text-zinc-400">Applications built and hosted on your Redmi 9i.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <Link
            to="/projects/new"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" />
            New Project
          </Link>
        </div>
      </div>

      <search>
        <div className="relative">
          <Search className="h-4 w-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <label htmlFor="project-search" className="sr-only">
            Search projects
          </label>
          <input
            id="project-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter projects by name, repository, or framework..."
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900/60 pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-zinc-500"
          />
        </div>
      </search>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 rounded-2xl border border-zinc-800 bg-zinc-900/40 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 p-12 text-center">
          <Rocket className="h-10 w-10 text-emerald-400 mx-auto mb-3" />
          <h2 className="text-lg font-semibold text-white">No projects yet</h2>
          <p className="mt-1 text-sm text-zinc-400 max-w-md mx-auto">
            Connect any public GitHub repository URL and deploy it to your Redmi 9i in one click.
          </p>
          <Link
            to="/projects/new"
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" />
            Create your first project
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((project) => (
            <div
              key={project.id}
              className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 flex flex-col justify-between hover:border-zinc-700 transition-colors"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <Link to={`/projects/${project.id}`} className="font-semibold text-white hover:text-emerald-300 truncate">
                    {project.name}
                  </Link>
                  <StatusBadge status={project.status} />
                </div>
                <p className="mt-1 text-xs text-zinc-400 truncate">{project.repoUrl}</p>
                <div className="mt-3 flex items-center gap-3 text-xs text-zinc-500">
                  <span className="inline-flex items-center gap-1">
                    <GitBranch className="h-3.5 w-3.5" />
                    {project.branch}
                  </span>
                  <span className="uppercase tracking-wider text-[11px] text-zinc-400">{project.framework}</span>
                  {project.port && <span>:{project.port}</span>}
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-zinc-800/80 flex items-center justify-between gap-2">
                {project.publicUrl ? (
                  <a
                    href={project.publicUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline truncate"
                  >
                    Visit App
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  <span className="text-xs text-zinc-500">Not published yet</span>
                )}
                <Link
                  to={`/projects/${project.id}`}
                  className="text-xs font-medium text-zinc-300 hover:text-white rounded-md bg-zinc-800 px-2.5 py-1"
                >
                  Manage
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
