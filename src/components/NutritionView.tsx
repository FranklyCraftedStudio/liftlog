import React from 'react';
import {
  Barcode,
  Camera,
  CloudUpload,
  Flame,
  PenLine,
  Sparkles,
  Trash2,
  Utensils,
} from 'lucide-react';
import { getTodayISO } from '../config';
import type { NutritionLogEntry, NutritionSource } from '../types';
import type { AddMealInitialMode } from './AddMealSheet';

interface NutritionViewProps {
  entries: NutritionLogEntry[];
  calorieTarget: number;
  proteinTarget: number;
  pendingCount: number;
  isRetrying: boolean;
  onOpenAddMeal: (mode: AddMealInitialMode) => void;
  onRetryOffline: () => void;
  onDeleteEntry: (localId: string) => void;
}

const SOURCE_LABELS: Record<NutritionSource, string> = {
  photo: 'Photo AI',
  text: 'AI Estimate',
  barcode: 'Barcode',
  manual: 'Manual',
};

export const NutritionView: React.FC<NutritionViewProps> = ({
  entries,
  calorieTarget,
  proteinTarget,
  pendingCount,
  isRetrying,
  onOpenAddMeal,
  onRetryOffline,
  onDeleteEntry,
}) => {
  const today = getTodayISO();
  const todayEntries = entries.filter((e) => e.payload.date === today);

  const totals = todayEntries.reduce(
    (acc, e) => ({
      calories: acc.calories + e.payload.calories,
      protein: acc.protein + e.payload.protein,
      carbs: acc.carbs + e.payload.carbs,
      fat: acc.fat + e.payload.fat,
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );

  const calPct = Math.min(100, Math.round((totals.calories / Math.max(1, calorieTarget)) * 100));
  const proPct = Math.min(100, Math.round((totals.protein / Math.max(1, proteinTarget)) * 100));
  const calRemaining = calorieTarget - totals.calories;

  return (
    <div className="space-y-3.5">
      {/* Pending Offline Sync Banner */}
      {pendingCount > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-amber-300">
              {pendingCount} meal{pendingCount === 1 ? '' : 's'} waiting to sync
            </p>
            <p className="text-xs text-amber-200/80">Saved locally — auto-retries online.</p>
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

      {/* Daily Calories & Protein Dashboard */}
      <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/95 p-4 shadow-lg shadow-black/30">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-zinc-200">
              Today&apos;s Nutrition
            </h2>
          </div>
          <span className="text-xs font-semibold tabular-nums text-zinc-400">
            {calRemaining >= 0
              ? `${calRemaining.toLocaleString()} kcal left`
              : `${Math.abs(calRemaining).toLocaleString()} kcal over`}
          </span>
        </div>

        {/* Calories Bar */}
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold text-zinc-400">Calories</span>
            <span className="text-base font-extrabold tabular-nums text-white">
              {totals.calories.toLocaleString()}{' '}
              <span className="text-xs font-semibold text-zinc-500">
                / {calorieTarget.toLocaleString()} kcal
              </span>
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                calRemaining < 0 ? 'bg-amber-400' : 'bg-white'
              }`}
              style={{ width: `${calPct}%` }}
            />
          </div>
        </div>

        {/* Protein Bar (key target from tracker: ~150g/day) */}
        <div className="mt-3.5 space-y-1.5">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold text-emerald-400">Protein Target</span>
            <span className="text-base font-extrabold tabular-nums text-emerald-300">
              {totals.protein}g{' '}
              <span className="text-xs font-semibold text-zinc-500">/ {proteinTarget}g</span>
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${proPct}%` }}
            />
          </div>
        </div>

        {/* Carbs & Fat Pills */}
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <div className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2">
            <span className="text-xs font-semibold text-sky-400">Carbs</span>
            <span className="text-sm font-extrabold tabular-nums text-white">
              {totals.carbs}g
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2">
            <span className="text-xs font-semibold text-amber-400">Fat</span>
            <span className="text-sm font-extrabold tabular-nums text-white">
              {totals.fat}g
            </span>
          </div>
        </div>
      </section>

      {/* Quick Action Bar: Photo AI, Describe, Barcode, Manual */}
      <div className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => onOpenAddMeal('photo')}
          className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl border border-emerald-500/35 bg-emerald-500/15 px-2 text-emerald-200 transition active:scale-95"
        >
          <Camera className="h-5 w-5 text-emerald-400" />
          <span className="text-[11px] font-extrabold">Photo AI</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenAddMeal('text')}
          className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl border border-zinc-800 bg-zinc-900 px-2 text-zinc-100 transition hover:bg-zinc-800 active:scale-95"
        >
          <Sparkles className="h-5 w-5 text-sky-400" />
          <span className="text-[11px] font-extrabold">Describe</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenAddMeal('barcode')}
          className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl border border-zinc-800 bg-zinc-900 px-2 text-zinc-100 transition hover:bg-zinc-800 active:scale-95"
        >
          <Barcode className="h-5 w-5 text-amber-400" />
          <span className="text-[11px] font-extrabold">Barcode</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenAddMeal('manual')}
          className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl border border-zinc-800 bg-zinc-900 px-2 text-zinc-100 transition hover:bg-zinc-800 active:scale-95"
        >
          <PenLine className="h-5 w-5 text-zinc-400" />
          <span className="text-[11px] font-extrabold">Manual</span>
        </button>
      </div>

      {/* Today's Food Log */}
      {todayEntries.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-12 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-800/80 text-zinc-400">
            <Utensils className="h-7 w-7" />
          </div>
          <h3 className="text-base font-bold text-white">No meals logged today</h3>
          <p className="mt-1 max-w-xs text-sm text-zinc-400">
            Snap a photo, describe your meal, or scan a barcode above to start tracking calories
            and protein.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {todayEntries.map((entry) => {
            const dotClass =
              entry.status === 'synced'
                ? 'bg-emerald-400'
                : entry.status === 'mock'
                  ? 'bg-sky-400'
                  : 'bg-amber-400 animate-pulse';

            const statusLabel =
              entry.status === 'synced'
                ? 'Synced'
                : entry.status === 'mock'
                  ? 'Mock'
                  : 'Pending';

            return (
              <article
                key={entry.localId}
                className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-zinc-200">
                        {entry.payload.meal}
                      </span>
                      <span className="rounded-full border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] font-semibold text-zinc-400">
                        {SOURCE_LABELS[entry.payload.source]}
                      </span>
                      <span className="text-[11px] text-zinc-500">{entry.payload.time}</span>
                    </div>
                    <h3 className="text-base font-bold leading-snug text-white">
                      {entry.payload.name}
                    </h3>
                    <p className="text-xs text-zinc-400">{entry.payload.servingLabel}</p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <div className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-950 px-2 py-1">
                      <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                      <span className="text-[10px] font-semibold text-zinc-300">
                        {statusLabel}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteEntry(entry.localId)}
                      aria-label={`Remove ${entry.payload.name} from local log`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs font-bold tabular-nums">
                  <span className="rounded-lg bg-zinc-950 px-2.5 py-1 text-white">
                    {entry.payload.calories} kcal
                  </span>
                  <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                    P {entry.payload.protein}g
                  </span>
                  <span className="rounded-lg bg-zinc-950 px-2 py-1 text-sky-300">
                    C {entry.payload.carbs}g
                  </span>
                  <span className="rounded-lg bg-zinc-950 px-2 py-1 text-amber-300">
                    F {entry.payload.fat}g
                  </span>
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
