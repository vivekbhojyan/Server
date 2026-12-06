import React from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  FolderGit2,
  LayoutDashboard,
  LogOut,
  Plus,
  Server,
  Settings,
  Shield,
  Smartphone,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
      isActive
        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
        : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'
    }`;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col md:flex-row">
      <aside className="w-full md:w-64 border-b md:border-b-0 md:border-r border-zinc-800/80 bg-zinc-950/90 p-4 flex flex-col justify-between shrink-0">
        <div>
          <Link to="/dashboard" className="flex items-center gap-2.5 px-2 py-2 mb-6">
            <div className="h-9 w-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <div className="font-semibold text-sm tracking-tight text-white">Build Server</div>
              <div className="text-[11px] text-zinc-400">Redmi 9i • Termux Engine</div>
            </div>
          </Link>

          <nav aria-label="Main navigation" className="space-y-1">
            <NavLink to="/dashboard" className={navClass}>
              <LayoutDashboard className="h-4 w-4" />
              Dashboard
            </NavLink>
            <NavLink to="/projects/new" className={navClass}>
              <Plus className="h-4 w-4" />
              New Deployment
            </NavLink>
            <NavLink to="/github" className={navClass}>
              <FolderGit2 className="h-4 w-4" />
              GitHub Connection
            </NavLink>
            <NavLink to="/monitoring" className={navClass}>
              <Activity className="h-4 w-4" />
              Resource Monitor
            </NavLink>
            <NavLink to="/settings" className={navClass}>
              <Settings className="h-4 w-4" />
              Account Settings
            </NavLink>
            {user?.role === 'admin' && (
              <NavLink to="/admin" className={navClass}>
                <Shield className="h-4 w-4" />
                Admin Console
              </NavLink>
            )}
          </nav>
        </div>

        <div className="mt-6 pt-4 border-t border-zinc-800/80">
          <div className="flex items-center gap-2.5 px-2 mb-3">
            <div className="h-8 w-8 rounded-full bg-zinc-800 flex items-center justify-center text-xs font-semibold text-emerald-300">
              {user?.name?.charAt(0).toUpperCase() || 'U'}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-zinc-200 truncate">{user?.name}</div>
              <div className="text-[11px] text-zinc-500 truncate">{user?.email}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-zinc-400 hover:bg-zinc-900 hover:text-red-300 transition-colors"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        <header className="h-14 border-b border-zinc-800/80 px-6 flex items-center justify-between bg-zinc-950/60 backdrop-blur">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <Server className="h-3.5 w-3.5 text-emerald-400" />
            <span>Self-Service Deployment Engine</span>
          </div>
          <Link
            to="/projects/new"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Deploy Project
          </Link>
        </header>
        <div className="p-6 max-w-6xl mx-auto">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
