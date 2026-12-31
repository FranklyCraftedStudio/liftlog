import React, { useEffect, useRef, useState } from 'react';
import { BellRing, Minus, Pause, Play, Plus, SkipForward, Timer } from 'lucide-react';
import { REST_PRESETS } from '../config';
import { playRestCompleteCue, triggerHaptic, unlockAudio } from '../utils/feedback';

export interface RestTimerState {
  active: boolean;
  totalSeconds: number;
  endTime: number | null; // epoch ms when running
  remainingMs: number; // snapshot when paused or finished
  paused: boolean;
  completed: boolean;
  exerciseName?: string;
}

interface RestTimerBannerProps {
  timer: RestTimerState;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  onSelectPreset: (seconds: number, exerciseName?: string, rememberForExercise?: boolean) => void;
  onTogglePause: () => void;
  onAdjustSeconds: (deltaSeconds: number) => void;
  onSkip: () => void;
  onComplete: () => void;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const RestTimerBanner: React.FC<RestTimerBannerProps> = ({
  timer,
  soundEnabled,
  hapticsEnabled,
  onSelectPreset,
  onTogglePause,
  onAdjustSeconds,
  onSkip,
  onComplete,
}) => {
  const [displayMs, setDisplayMs] = useState<number>(timer.remainingMs);
  const hasAlertedRef = useRef<boolean>(false);

  // Reset alert guard whenever a fresh timer starts or gets extended
  useEffect(() => {
    if (!timer.completed) {
      hasAlertedRef.current = false;
    }
  }, [timer.completed, timer.endTime, timer.totalSeconds]);

  useEffect(() => {
    if (!timer.active) return;

    if (timer.paused || timer.completed || !timer.endTime) {
      setDisplayMs(timer.remainingMs);
      return;
    }

    const tick = () => {
      const left = Math.max(0, (timer.endTime ?? 0) - Date.now());
      setDisplayMs(left);
      if (left <= 0 && !hasAlertedRef.current) {
        hasAlertedRef.current = true;
        playRestCompleteCue(soundEnabled, hapticsEnabled);
        onComplete();
      }
    };

    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [
    timer.active,
    timer.paused,
    timer.completed,
    timer.endTime,
    timer.remainingMs,
    soundEnabled,
    hapticsEnabled,
    onComplete,
  ]);

  if (!timer.active) return null;

  const progressPct =
    timer.totalSeconds > 0
      ? Math.min(100, Math.max(0, (displayMs / (timer.totalSeconds * 1000)) * 100))
      : 0;

  return (
    <div className="shrink-0 border-t border-zinc-800 bg-zinc-900/98 shadow-2xl shadow-black">
      {/* Progress bar */}
      <div className="h-1 w-full bg-zinc-800">
        <div
          className={`h-full transition-[width] duration-200 ${
            timer.completed ? 'bg-emerald-400' : 'bg-emerald-500'
          }`}
          style={{ width: timer.completed ? '100%' : `${progressPct}%` }}
        />
      </div>

      <div className="mx-auto max-w-lg px-3 py-2.5">
        {/* Top Row: Clock + +/-15s + Pause + Skip */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                timer.completed
                  ? 'animate-pulse bg-emerald-500 text-zinc-950'
                  : 'bg-emerald-500/15 text-emerald-400'
              }`}
            >
              {timer.completed ? (
                <BellRing className="h-5 w-5" />
              ) : (
                <Timer className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-2xl font-extrabold leading-none tabular-nums ${
                    timer.completed ? 'text-emerald-400' : 'text-white'
                  }`}
                >
                  {formatClock(displayMs)}
                </span>
                <span className="truncate text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  {timer.completed
                    ? 'Rest Done!'
                    : timer.paused
                      ? 'Paused'
                      : timer.exerciseName
                        ? timer.exerciseName
                        : 'Resting'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!timer.completed && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    triggerHaptic(10, hapticsEnabled);
                    onAdjustSeconds(-15);
                  }}
                  aria-label="Subtract 15 seconds"
                  className="flex min-h-[42px] items-center gap-0.5 rounded-xl border border-zinc-700 bg-zinc-800 px-2 text-xs font-bold text-zinc-200 transition active:scale-95"
                >
                  <Minus className="h-3 w-3" />
                  <span>15s</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    triggerHaptic(12, hapticsEnabled);
                    onTogglePause();
                  }}
                  aria-label={timer.paused ? 'Resume rest timer' : 'Pause rest timer'}
                  className="flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800 text-zinc-100 transition active:scale-95"
                >
                  {timer.paused ? (
                    <Play className="h-4 w-4 fill-current" />
                  ) : (
                    <Pause className="h-4 w-4 fill-current" />
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                unlockAudio();
                triggerHaptic(12, hapticsEnabled);
                onAdjustSeconds(15);
              }}
              aria-label="Add 15 seconds"
              className="flex min-h-[42px] items-center gap-0.5 rounded-xl border border-zinc-700 bg-zinc-800 px-2 text-xs font-bold text-zinc-100 transition active:scale-95"
            >
              <Plus className="h-3 w-3" />
              <span>15s</span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic(10, hapticsEnabled);
                onSkip();
              }}
              aria-label="Skip rest timer"
              className="flex min-h-[42px] items-center gap-1 rounded-xl border border-zinc-700/80 bg-zinc-950 px-2.5 text-xs font-bold text-zinc-300 transition hover:text-white active:scale-95"
            >
              <SkipForward className="h-3.5 w-3.5" />
              <span>{timer.completed ? 'Done' : 'Skip'}</span>
            </button>
          </div>
        </div>

        {/* Bottom Row: Preset Toggles (auto-saved per exercise when resting) */}
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {REST_PRESETS.map((preset) => {
            const isCurrent = timer.totalSeconds === preset.seconds && !timer.completed;
            return (
              <button
                key={preset.seconds}
                type="button"
                onClick={() => {
                  unlockAudio();
                  triggerHaptic(12, hapticsEnabled);
                  onSelectPreset(preset.seconds, timer.exerciseName, true);
                }}
                className={`min-h-[42px] rounded-lg border text-xs font-bold transition active:scale-95 ${
                  isCurrent
                    ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                    : 'border-zinc-800 bg-zinc-950/80 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
