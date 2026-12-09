import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ArrowDownToLine } from 'lucide-react';

interface LogViewerProps {
  lines: string[];
  title: string;
  emptyText?: string;
  rightSlot?: React.ReactNode;
  heightClass?: string;
}

interface ParsedLogLine {
  time: string;
  fullTime: string;
  stream: 'stdout' | 'stderr' | 'system' | null;
  message: string;
  level: 'error' | 'warn' | 'success' | 'info';
}

const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;
const LINE_RE = /^\[(\d{4}-\d{2}-\d{2}T[^\]]+)\]\s*(?:\[(stdout|stderr|system)\]\s*)?(.*)$/s;

function formatLocalTime(iso: string): { time: string; fullTime: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { time: '', fullTime: iso };
  }
  const time = date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return { time, fullTime: date.toLocaleString() };
}

function cleanMessage(raw: string): string {
  const noAnsi = raw.replace(ANSI_RE, '');
  if (!noAnsi.includes('\r')) return noAnsi.trimEnd();
  const segments = noAnsi.split('\r').map((s) => s.trimEnd()).filter(Boolean);
  return segments.length > 0 ? segments[segments.length - 1] : '';
}

function parseLogLine(raw: string): ParsedLogLine {
  const match = raw.match(LINE_RE);
  let time = '';
  let fullTime = '';
  let stream: ParsedLogLine['stream'] = null;
  let body = raw;

  if (match) {
    const parsedTime = formatLocalTime(match[1]);
    time = parsedTime.time;
    fullTime = parsedTime.fullTime;
    stream = (match[2] as ParsedLogLine['stream']) || null;
    body = match[3] ?? '';
  }

  const message = cleanMessage(body);
  const lower = message.toLowerCase();

  let level: ParsedLogLine['level'] = 'info';
  if (
    lower.includes('error') ||
    lower.includes('failed') ||
    lower.includes('exception') ||
    lower.includes('traceback') ||
    lower.includes('eaddrinuse') ||
    lower.includes('permissionerror')
  ) {
    level = 'error';
  } else if (lower.includes('warn') || lower.includes('notice:') || lower.includes('deprecated')) {
    level = 'warn';
  } else if (
    lower.includes('live') ||
    lower.includes('running on') ||
    lower.includes('successfully') ||
    lower.includes('healthy') ||
    lower.includes('started')
  ) {
    level = 'success';
  }

  return { time, fullTime, stream, message, level };
}

export function LogViewer({
  lines,
  title,
  emptyText = 'Waiting for output...',
  rightSlot,
  heightClass = 'h-[460px]',
}: LogViewerProps) {
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(
    () => lines.map(parseLogLine).filter((item) => item.message.length > 0 || item.time.length > 0),
    [lines]
  );

  useEffect(() => {
    if (autoScroll) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [parsed.length, autoScroll]);

  const handleCopy = async () => {
    const text = parsed
      .map((l) => `${l.time ? `[${l.time}] ` : ''}${l.stream ? `[${l.stream}] ` : ''}${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className={`rounded-2xl border border-zinc-800 bg-zinc-950 p-4 flex flex-col ${heightClass}`}>
      <div className="text-xs font-semibold text-zinc-400 mb-3 flex items-center justify-between gap-2">
        <span>{title}</span>
        <div className="flex items-center gap-2">
          {rightSlot}
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors ${
              autoScroll
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
            }`}
            title="Toggle auto-scroll"
          >
            <ArrowDownToLine className="h-3 w-3" />
            Auto
          </button>
          <button
            type="button"
            onClick={handleCopy}
            disabled={parsed.length === 0}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto font-mono text-xs space-y-1 pr-1">
        {parsed.length === 0 ? (
          <div className="text-zinc-600">{emptyText}</div>
        ) : (
          parsed.map((item, i) => {
            const msgColor =
              item.level === 'error'
                ? 'text-red-300'
                : item.level === 'warn'
                ? 'text-amber-300'
                : item.level === 'success'
                ? 'text-emerald-300'
                : 'text-zinc-200';
            return (
              <div
                key={i}
                className="flex items-start gap-2.5 leading-relaxed rounded px-1.5 py-0.5 hover:bg-zinc-900/70"
              >
                {item.time && (
                  <span
                    title={item.fullTime}
                    className="shrink-0 text-[11px] text-zinc-500 tabular-nums select-none pt-[1px]"
                  >
                    {item.time}
                  </span>
                )}
                {item.stream && item.stream !== 'stdout' && (
                  <span
                    className={`shrink-0 rounded px-1 py-0.5 text-[10px] uppercase leading-none mt-0.5 select-none ${
                      item.stream === 'stderr'
                        ? 'bg-red-500/15 text-red-300 border border-red-500/20'
                        : 'bg-sky-500/15 text-sky-300 border border-sky-500/20'
                    }`}
                  >
                    {item.stream === 'stderr' ? 'err' : 'sys'}
                  </span>
                )}
                <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${msgColor}`}>
                  {item.message}
                </span>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
