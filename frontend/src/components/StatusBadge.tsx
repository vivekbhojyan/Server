import React from 'react';

const STYLES: Record<string, string> = {
  live: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  building: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  failed: 'bg-red-500/15 text-red-300 border-red-500/30',
  stopped: 'bg-zinc-700/40 text-zinc-300 border-zinc-600/40',
  created: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
};

export function StatusBadge({ status }: { status: string }) {
  const cls = STYLES[status] || STYLES.created;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${cls}`}>
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          status === 'live'
            ? 'bg-emerald-400 animate-pulse'
            : status === 'building'
            ? 'bg-amber-400 animate-ping'
            : status === 'failed'
            ? 'bg-red-400'
            : 'bg-zinc-400'
        }`}
      />
      {status}
    </span>
  );
}
