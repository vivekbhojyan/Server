import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, FolderGit2, Check } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';

export function GitHubConnectPage() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [githubUsername, setGithubUsername] = useState(user?.githubUsername || '');
  const [repoUrl, setRepoUrl] = useState('');
  const [saved, setSaved] = useState(false);

  const handleSaveUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.patch('/auth/profile', { githubUsername });
    await refreshUser();
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  const handleQuickDeploy = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoUrl.trim()) return;
    navigate(`/projects/new?repo=${encodeURIComponent(repoUrl.trim())}`);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">GitHub Repository Connection</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Link your GitHub handle and import any public repository directly into the Redmi 9i deployment engine.
        </p>
      </div>

      <form onSubmit={handleSaveUsername} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <FolderGit2 className="h-4 w-4 text-emerald-400" />
          GitHub Account Handle
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1">
            <label htmlFor="gh-username" className="sr-only">
              GitHub Username
            </label>
            <input
              id="gh-username"
              type="text"
              placeholder="e.g. octocat"
              value={githubUsername}
              onChange={(e) => setGithubUsername(e.target.value)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-zinc-800 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700"
          >
            {saved ? <Check className="h-4 w-4 text-emerald-400" /> : null}
            {saved ? 'Saved' : 'Save Handle'}
          </button>
        </div>
      </form>

      <form onSubmit={handleQuickDeploy} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
        <h2 className="text-sm font-semibold text-white">Import GitHub Repository</h2>
        <p className="text-xs text-zinc-400">
          Paste an HTTPS GitHub repository URL to auto-detect its framework and configure deployment.
        </p>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="url"
            required
            aria-label="GitHub Repository URL"
            placeholder="https://github.com/owner/repo"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            Continue
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
