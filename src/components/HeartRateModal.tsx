import React from 'react';
import { Activity, Bluetooth, Heart, RotateCcw, Unplug, Watch, X } from 'lucide-react';
import { getHeartRateZone, type HeartRateStatus } from '../utils/heartRate';

interface HeartRateModalProps {
  open: boolean;
  status: HeartRateStatus;
  deviceName: string | null;
  currentBpm: number | null;
  avgBpm: number | null;
  peakBpm: number | null;
  sampleCount: number;
  errorMessage: string | null;
  onClose: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onResetExerciseStats: () => void;
}

export const HeartRateModal: React.FC<HeartRateModalProps> = ({
  open,
  status,
  deviceName,
  currentBpm,
  avgBpm,
  peakBpm,
  sampleCount,
  errorMessage,
  onClose,
  onConnect,
  onDisconnect,
  onResetExerciseStats,
}) => {
  if (!open) return null;

  const zone = currentBpm !== null ? getHeartRateZone(currentBpm) : null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Heart Rate Monitor"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="shrink-0 border-b border-zinc-800/80 px-4 pb-3 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-zinc-700 sm:hidden" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/15 text-rose-400">
                <Heart
                  className={`h-5 w-5 ${status === 'connected' ? 'fill-rose-500 animate-pulse' : ''}`}
                />
              </div>
              <div>
                <h2 className="text-lg font-extrabold tracking-tight text-white">
                  Heart Rate Monitor
                </h2>
                <p className="text-xs text-zinc-400">
                  {status === 'connected'
                    ? `Connected · ${deviceName ?? 'BLE Sensor'}`
                    : status === 'connecting'
                      ? 'Pairing via Bluetooth...'
                      : 'Live BPM + auto Avg & Peak logging'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Heart Rate Monitor"
              className="flex h-[44px] w-[44px] items-center justify-center rounded-xl bg-zinc-800/80 text-zinc-300 transition hover:text-white active:scale-95"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="app-scroll flex-1 space-y-4 px-4 py-4">
          {status === 'connected' ? (
            <>
              {/* Live BPM Display */}
              <div className="flex flex-col items-center rounded-2xl border border-rose-500/25 bg-zinc-950/90 px-4 py-6 text-center">
                <div className="flex items-baseline gap-2">
                  <span className="text-6xl font-black tracking-tight tabular-nums text-white">
                    {currentBpm ?? '—'}
                  </span>
                  <span className="text-base font-bold uppercase tracking-wider text-rose-400">
                    bpm
                  </span>
                </div>

                {zone && (
                  <span
                    className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${zone.badgeClass}`}
                  >
                    <Activity className="h-3.5 w-3.5" />
                    <span>{zone.label}</span>
                  </span>
                )}
              </div>

              {/* Current Exercise Avg & Peak */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Exercise Avg
                  </p>
                  <p className="mt-1 text-2xl font-extrabold tabular-nums text-white">
                    {avgBpm ?? '—'}{' '}
                    <span className="text-xs font-semibold text-zinc-500">bpm</span>
                  </p>
                </div>
                <div className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Exercise Peak
                  </p>
                  <p className="mt-1 text-2xl font-extrabold tabular-nums text-rose-400">
                    {peakBpm ?? '—'}{' '}
                    <span className="text-xs font-semibold text-zinc-500">bpm</span>
                  </p>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-zinc-400">
                When you tap <strong className="text-zinc-200">Complete Set</strong>, your Avg &amp;
                Peak BPM ({sampleCount} reading{sampleCount === 1 ? '' : 's'}) will automatically
                log to your Google Sheet and reset for the next exercise.
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onResetExerciseStats}
                  className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-bold text-zinc-100 transition hover:bg-zinc-700 active:scale-95"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Reset Exercise HR</span>
                </button>

                <button
                  type="button"
                  onClick={onDisconnect}
                  className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25 active:scale-95"
                >
                  <Unplug className="h-4 w-4" />
                  <span>Disconnect</span>
                </button>
              </div>
            </>
          ) : (
            <>
              {errorMessage && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-200">
                  {errorMessage}
                </div>
              )}

              {status === 'unsupported' ? (
                <div className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 text-sm text-zinc-300">
                  Web Bluetooth isn&apos;t available in this browser. Open LiftLog in{' '}
                  <strong className="text-white">Chrome on your Galaxy S23 Ultra</strong> to
                  stream live heart rate.
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onConnect}
                  disabled={status === 'connecting'}
                  className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 text-base font-extrabold text-white shadow-md shadow-rose-500/20 transition hover:bg-rose-400 active:scale-[0.98] disabled:opacity-60"
                >
                  <Bluetooth className="h-5 w-5" />
                  <span>
                    {status === 'connecting' ? 'Connecting...' : 'Connect Bluetooth HR'}
                  </span>
                </button>
              )}

              {/* Galaxy Watch4 Classic Broadcast Tip */}
              <div className="rounded-2xl border border-zinc-800/90 bg-zinc-950/75 p-3.5">
                <div className="mb-1.5 flex items-center gap-2 text-xs font-bold text-zinc-200">
                  <Watch className="h-4 w-4 text-emerald-400" />
                  <span>Galaxy Watch4 Classic Tip</span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Samsung Health doesn&apos;t broadcast standard Bluetooth HR by default. To pair
                  your Watch4 Classic, open a free Wear OS broadcaster app like{' '}
                  <strong className="text-zinc-200">Heart for Bluetooth</strong> on your watch
                  first, then tap <strong className="text-zinc-200">Connect Bluetooth HR</strong>{' '}
                  here. Standard chest straps (Polar, Wahoo, Garmin) connect directly.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
