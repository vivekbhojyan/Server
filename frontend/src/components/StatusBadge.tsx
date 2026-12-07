import React from 'react';

const ACTIVE_STATES = new Set([
  'building',
  'QUEUED',
  'VALIDATING',
  'CLONING',
  'INSTALLING',
  'BUILDING',
  'STARTING',
  'HEALTH_CHECK',
]);

export function StatusBadge({ status }: { status: string }) {
  const upper = String(status || 'created').toUpperCase();
  const isLive = upper === 'LIVE';
  const isActive = ACTIVE_STATES.has(status) || ACTIVE_STATES.has(upper);
  const isFailed = upper.startsWith('FAILED') || upper === 'TIMED_OUT';
  const isStopped = upper === 'STOPPED' || upper === 'CANCELLED';

  const cls = isLive
    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    : isActive
    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
    : isFailed
    ? 'bg-red-500/15 text-red-300 border-red-500/30'
    : isStopped
    ? 'bg-zinc-700/40 text-zinc-300 border-zinc-600/40'
    : 'bg-sky-500/15 text-sky-300 border-sky-500/30';

  const dotCls = isLive
    ? 'bg-emerald-400 animate-pulse'
    : isActive
    ? 'bg-amber-400 animate-ping'
    : isFailed
    ? 'bg-red-400'
    : 'bg-zinc-400';

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotCls}`} />
      {status}
    </span>
  );
}
