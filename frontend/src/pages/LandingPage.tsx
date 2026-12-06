import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Cpu, GitBranch, Globe, Lock, Smartphone, Terminal } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function LandingPage() {
  const { user } = useAuth();

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800/80 px-6 py-4 flex items-center justify-between max-w-6xl mx-auto">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
            <Smartphone className="h-5 w-5" />
          </div>
          <span className="font-bold text-lg tracking-tight">Build Server</span>
        </div>
        <div className="flex items-center gap-3">
          {user ? (
            <Link
              to="/dashboard"
              className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors"
            >
              Open Dashboard
            </Link>
          ) : (
            <>
              <Link to="/login" className="text-sm text-zinc-300 hover:text-white px-3 py-2">
                Sign in
              </Link>
              <Link
                to="/register"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors"
              >
                Get Started
              </Link>
            </>
          )}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-20">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300 mb-6">
            <Smartphone className="h-3.5 w-3.5" />
            Powered by Redmi 9i + Termux + Cloudflare Named Tunnel
          </div>
          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight text-white leading-tight">
            Deploy web apps directly from GitHub to your Android phone.
          </h1>
          <p className="mt-6 text-lg text-zinc-400 leading-relaxed">
            A self-service Vercel-style hosting platform. Paste your GitHub repository URL, review auto-detected build settings,
            add environment variables, and click Deploy. Every clone, install, build, health check, and reverse-proxy route runs
            automatically on your Redmi 9i.
          </p>
          <div className="mt-8 flex flex-wrap gap-4">
            <Link
              to={user ? '/projects/new' : '/register'}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors"
            >
              Deploy a Project
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-6 py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors"
            >
              Sign In to Console
            </Link>
          </div>
        </div>

        <div className="mt-20 grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              icon: GitBranch,
              title: 'Zero-Script Git Deploys',
              desc: 'Auto-detects Vite, React, Next.js, Express, and static sites directly from your repository.',
            },
            {
              icon: Terminal,
              title: 'Live SSE Build & Runtime Logs',
              desc: 'Stream every clone, install, build, and health-check step in real time via Server-Sent Events.',
            },
            {
              icon: Globe,
              title: 'Stable Reverse Proxy & Tunnel',
              desc: 'Unique port allocation per project with stable Named Cloudflare Tunnel routing and custom domain support.',
            },
            {
              icon: Lock,
              title: 'Encrypted Env & Isolation',
              desc: 'AES-256-GCM encrypted environment variables, secret log redaction, and per-project workspace isolation.',
            },
            {
              icon: Cpu,
              title: 'Redmi 9i Resource Guard',
              desc: 'Built-in concurrency limits, build timeouts, storage quotas, and live memory/CPU telemetry.',
            },
            {
              icon: Smartphone,
              title: 'Hybrid Postgres + Phone Storage',
              desc: 'Local persistent storage on Termux with automatic synchronization queue to PostgreSQL.',
            },
          ].map((f) => (
            <div key={f.title} className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-6">
              <f.icon className="h-6 w-6 text-emerald-400 mb-4" />
              <h2 className="font-semibold text-white">{f.title}</h2>
              <p className="mt-2 text-sm text-zinc-400 leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
