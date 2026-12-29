import React, { useEffect, useState } from 'react';
import { ClipboardList, CloudUpload, Heart, Trash2 } from 'lucide-react';
import { getMuscleBadgeStyle } from '../config';
import type { SessionLogEntry } from '../types';

interface SessionLogViewProps {
  entries: SessionLogEntry[];
  pendingCount: number;
  isRetrying: boolean;
  onRetryOffline: () => void;
  onClearSession: () => void;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const SessionLogView: React.FC<SessionLogViewProps> = ({
  entries,
  pendingCount,
  isRetrying,
  onRetryOffline,
  onClearSession,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!confirmClear) return;
    const id = window.setTimeout(() => setConfirmClear(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmClear]);

  const totalSets = entries.reduce((sum, e) => sum + e.payload.sets, 0);
  const totalVolume = entries.reduce(
    (sum, e) => sum + e.payload.sets * e.payload.reps * e.payload.weight,
    0
  );

  return (
    <div className="space-y-3.5">
      {/* Pending Offline Retry Banner */}
      {pendingCount > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-amber-300">
              {pendingCount} set{pendingCount === 1 ? '' : 's'} waiting to sync
            </p>
            <p className="text-xs text-amber-200/80">
              Saved locally — auto-retries when back online.
            </p>
          </div>
          <button
            type="button"
            onClick={onRetryOffline}
            disabled={isRetrying}
            className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-extrabold text-zinc-950 transition active:scale-95 disabled:opacity-60"
          >
            <CloudUpload className="h-4 w-4" />
            <span>{isRetrying ? 'Syncing...' : 'Retry Sync'}</span>
          </button>
        </div>
      )}

      {/* Session Summary + Clear Button */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5">
        <div className="flex items-center gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Total Sets
            </p>
            <p className="text-xl font-extrabold tabular-nums text-white">{totalSets}</p>
          </div>
          <div className="h-8 w-px bg-zinc-800" />
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Volume
            </p>
            <p className="text-xl font-extrabold tabular-nums text-white">
              {Math.round(totalVolume).toLocaleString()}{' '}
              <span className="text-xs font-semibold text-zinc-400">lb</span>
            </p>
          </div>
        </div>

        {entries.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true);
                return;
              }
              setConfirmClear(false);
              onClearSession();
            }}
            className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition active:scale-95 ${
              confirmClear
                ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:text-white'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{confirmClear ? 'Confirm Clear?' : 'Clear Session'}</span>
          </button>
        )}
      </div>

      {/* Empty State */}
      {entries.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-14 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-800/80 text-zinc-400">
            <ClipboardList className="h-7 w-7" />
          </div>
          <h3 className="text-base font-bold text-white">No sets logged yet</h3>
          <p className="mt-1 max-w-xs text-sm text-zinc-400">
            Completed exercises from your Queue or ad-hoc entries will appear here for quick
            verification.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {entries.map((entry) => {
            const dotClass =
              entry.status === 'synced'
                ? 'bg-emerald-400'
                : entry.status === 'mock'
                  ? 'bg-sky-400'
                  : 'bg-amber-400 animate-pulse';

            const statusText =
              entry.status === 'synced'
                ? entry.tab
                  ? `Synced · ${entry.tab}${entry.row ? ` #${entry.row}` : ''}`
                  : 'Synced'
                : entry.status === 'mock'
                  ? 'Local'
                  : 'Pending Sync';

            const statusTextColor =
              entry.status === 'synced'
                ? 'text-emerald-300'
                : entry.status === 'mock'
                  ? 'text-sky-300'
                  : 'text-amber-300';

            return (
              <article
                key={entry.localId}
                className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getMuscleBadgeStyle(
                          entry.payload.muscleGroup
                        )}`}
                      >
                        {entry.payload.muscleGroup}
                      </span>
                      <span className="text-[11px] font-medium text-zinc-500">
                        {formatTime(entry.loggedAt)}
                      </span>
                    </div>
                    <h3 className="text-base font-bold leading-snug text-white">
                      {entry.payload.exercise}
                    </h3>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-1">
                    <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                    <span className={`text-[11px] font-semibold ${statusTextColor}`}>
                      {statusText}
                    </span>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-sm">
                  <span className="rounded-lg bg-zinc-950 px-2.5 py-1 font-bold tabular-nums text-white">
                    {entry.payload.weight} lb
                  </span>
                  <span className="rounded-lg bg-zinc-950 px-2.5 py-1 font-bold tabular-nums text-zinc-200">
                    {entry.payload.sets} × {entry.payload.reps}
                  </span>
                  {entry.payload.rir && (
                    <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs font-bold text-emerald-300">
                      RIR {entry.payload.rir}
                    </span>
                  )}
                  {(entry.payload.avgHr !== undefined || entry.payload.peakHr !== undefined) && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-xs font-bold tabular-nums text-rose-300">
                      <Heart className="h-3 w-3 fill-rose-500 text-rose-400" />
                      <span>
                        Avg {entry.payload.avgHr ?? '—'} · Peak {entry.payload.peakHr ?? '—'}
                      </span>
                    </span>
                  )}
                </div>

                {entry.payload.notes && (
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    {entry.payload.notes}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
