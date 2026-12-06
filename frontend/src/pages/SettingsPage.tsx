import React, { useState } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';

export function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [githubUsername, setGithubUsername] = useState(user?.githubUsername || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('');
    setError('');
    try {
      await api.patch('/auth/profile', {
        name,
        githubUsername,
        ...(newPassword ? { currentPassword, newPassword } : {}),
      });
      await refreshUser();
      setCurrentPassword('');
      setNewPassword('');
      setStatus('Account settings updated.');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not update settings.');
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Account Settings</h1>
        <p className="text-sm text-zinc-400">Manage your profile, linked GitHub handle, and password.</p>
      </div>

      {status && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {status}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="acc-name" className="text-sm font-medium text-zinc-200">Name</label>
          <input
            id="acc-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="acc-gh" className="text-sm font-medium text-zinc-200">GitHub Username</label>
          <input
            id="acc-gh"
            type="text"
            value={githubUsername}
            onChange={(e) => setGithubUsername(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
          />
        </div>

        <hr className="border-zinc-800 my-2" />
        <h2 className="text-sm font-semibold text-white">Change Password</h2>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="curr-pw" className="text-sm font-medium text-zinc-200">Current Password</label>
          <input
            id="curr-pw"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="new-pw" className="text-sm font-medium text-zinc-200">New Password</label>
          <input
            id="new-pw"
            type="password"
            minLength={6}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
          />
        </div>

        <button
          type="submit"
          className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
        >
          Save Settings
        </button>
      </form>
    </div>
  );
}
