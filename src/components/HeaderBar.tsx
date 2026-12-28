import React from 'react';
import { CloudOff, Dumbbell, RefreshCw, Settings, WifiOff } from 'lucide-react';
import { formatHeaderDate } from '../config';

interface HeaderBarProps {
  isMockMode: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  onRefresh: () => void;
  onRetryOffline: () => void;
  onOpenSettings: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  isMockMode,
  isOnline,
  isSyncing,
  pendingCount,
  onRefresh,
  onRetryOffline,
  onOpenSettings,
}) => {
  const todayLabel = formatHeaderDate();

  return (
    <header className="pt-safe shrink-0 border-b border-zinc-800/80 bg-zinc-950/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-lg items-center justify-between gap-2 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
            <Dumbbell className="h-5 w-5" strokeWidth={2.3} />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-lg font-extrabold tracking-tight text-white">
                LiftLog
              </h1>
              {pendingCount > 0 ? (
                <button
                  type="button"
                  onClick={onRetryOffline}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300 transition active:scale-95"
                  title="Tap to retry syncing offline sets"
                >
                  <CloudOff className="h-3 w-3" />
                  <span>{pendingCount} Pending</span>
                </button>
              ) : isMockMode ? (
                <span className="inline-flex shrink-0 items-center rounded-full border border-zinc-700 bg-zinc-800/90 px-2 py-0.5 text-[11px] font-semibold text-zinc-300">
                  Mock Mode
                </span>
              ) : !isOnline ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                  <WifiOff className="h-3 w-3" />
                  <span>Offline</span>
                </span>
              ) : null}
            </div>
            <p className="truncate text-xs font-medium text-zinc-400">{todayLabel}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isSyncing}
            aria-label="Sync and refresh workout queue"
            className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-semibold text-zinc-100 transition hover:bg-zinc-800 active:scale-95 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 text-emerald-400 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open settings"
            className="flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 transition hover:bg-zinc-800 hover:text-white active:scale-95"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>
      </div>
    </header>
  );
};
