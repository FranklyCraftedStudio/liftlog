import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  ClipboardList,
  CloudUpload,
  Dumbbell,
  Flame,
  Footprints,
  PenLine,
  Scale,
  Trash2,
  Utensils,
} from 'lucide-react';
import { getMuscleBadgeStyle, getTodayISO } from '../config';
import type {
  ActivityBurnEntry,
  NutritionLogEntry,
  SessionLogEntry,
  StepsLogEntry,
  WeightLogEntry,
} from '../types';

interface SessionLogViewProps {
  entries: SessionLogEntry[];
  nutritionEntries: NutritionLogEntry[];
  weightLog: WeightLogEntry[];
  stepsByDate: Record<string, StepsLogEntry>;
  activityBurnLog: ActivityBurnEntry[];
  pendingCount: number;
  isRetrying: boolean;
  onRetryOffline: () => void;
  onClearSession: () => void;
  onOpenDay: (dateIso: string) => void;
  onEditLift?: (entry: SessionLogEntry) => void;
  onDeleteLift?: (localId: string) => void;
}

type LogSubTab = 'allDays' | 'session';
type DayCategoryFilter = 'all' | 'food' | 'workouts';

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

function formatDayHeading(iso: string, todayIso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(y, m - 1, d);
  const formatted = dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  if (iso === todayIso) return `Today · ${formatted}`;
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  const yestIso = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(
    yest.getDate()
  ).padStart(2, '0')}`;
  if (iso === yestIso) return `Yesterday · ${formatted}`;
  return formatted;
}

export const SessionLogView: React.FC<SessionLogViewProps> = ({
  entries,
  nutritionEntries,
  weightLog,
  stepsByDate,
  activityBurnLog,
  pendingCount,
  isRetrying,
  onRetryOffline,
  onClearSession,
  onOpenDay,
  onEditLift,
  onDeleteLift,
}) => {
  const [subTab, setSubTab] = useState<LogSubTab>('allDays');
  const [filter, setFilter] = useState<DayCategoryFilter>('all');
  const [confirmClear, setConfirmClear] = useState(false);
  const todayIso = getTodayISO();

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

  // Build day-by-day history across ALL logged days
  const allDayGroups = useMemo(() => {
    const dateSet = new Set<string>();
    for (const m of nutritionEntries) dateSet.add(m.payload.date);
    for (const s of entries) dateSet.add(s.payload.date);
    for (const w of weightLog) dateSet.add(w.date);
    for (const a of activityBurnLog) dateSet.add(a.payload.date);
    for (const k of Object.keys(stepsByDate)) {
      if (stepsByDate[k]?.steps > 0) dateSet.add(k);
    }

    const sortedDates = Array.from(dateSet)
      .filter(Boolean)
      .sort((a, b) => b.localeCompare(a));

    return sortedDates
      .map((date) => {
        const meals = nutritionEntries.filter((m) => m.payload.date === date);
        const lifts = entries.filter((s) => s.payload.date === date);
        const weight = weightLog.find((w) => w.date === date) ?? null;
        const steps = stepsByDate[date] ?? null;
        const burns = activityBurnLog.filter((a) => a.payload.date === date);

        const totalCalories = meals.reduce((s, m) => s + m.payload.calories, 0);
        const totalProtein = meals.reduce((s, m) => s + m.payload.protein, 0);
        const daySets = lifts.reduce((s, l) => s + l.payload.sets, 0);

        return {
          date,
          meals,
          lifts,
          weight,
          steps,
          burns,
          totalCalories,
          totalProtein,
          daySets,
        };
      })
      .filter((group) => {
        if (filter === 'food') return group.meals.length > 0;
        if (filter === 'workouts') return group.lifts.length > 0 || group.burns.length > 0;
        return (
          group.meals.length > 0 ||
          group.lifts.length > 0 ||
          group.weight !== null ||
          (group.steps && group.steps.steps > 0) ||
          group.burns.length > 0
        );
      });
  }, [activityBurnLog, entries, filter, nutritionEntries, stepsByDate, weightLog]);

  return (
    <div className="space-y-3.5">
      {/* Sub-Tab Switcher: All Days History vs Current Lifting Session */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-zinc-800 bg-zinc-900/90 p-1">
        <button
          type="button"
          onClick={() => setSubTab('allDays')}
          className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl text-xs font-extrabold transition ${
            subTab === 'allDays'
              ? 'bg-emerald-500 text-zinc-950'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Calendar className="h-3.5 w-3.5" />
          <span>All Days ({allDayGroups.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('session')}
          className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl text-xs font-extrabold transition ${
            subTab === 'session'
              ? 'bg-emerald-500 text-zinc-950'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Dumbbell className="h-3.5 w-3.5" />
          <span>Workout Log ({entries.length})</span>
        </button>
      </div>

      {/* Pending Offline Retry Banner */}
      {pendingCount > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-amber-300">
              {pendingCount} item{pendingCount === 1 ? '' : 's'} waiting to sync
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

      {subTab === 'allDays' ? (
        <>
          {/* Category Filter Strip */}
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Everything' },
                { id: 'food', label: 'Meals Only' },
                { id: 'workouts', label: 'Workouts Only' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                  filter === opt.id
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {allDayGroups.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-14 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-800/80 text-zinc-400">
                <Calendar className="h-7 w-7" />
              </div>
              <h3 className="text-base font-bold text-white">No daily logs yet</h3>
              <p className="mt-1 max-w-xs text-sm text-zinc-400">
                Every meal, workout set, weigh-in, and step entry you log across any day will appear
                here grouped by date.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {allDayGroups.map((day) => (
                <section
                  key={day.date}
                  className="space-y-3 rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5"
                >
                  {/* Day Header */}
                  <div className="flex items-start justify-between gap-2 border-b border-zinc-800/80 pb-2.5">
                    <div>
                      <h3 className="text-sm font-extrabold text-white">
                        {formatDayHeading(day.date, todayIso)}
                      </h3>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-bold tabular-nums">
                        {day.meals.length > 0 && (
                          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                            {day.totalCalories.toLocaleString()} kcal · {day.totalProtein}g P (
                            {day.meals.length} meal{day.meals.length === 1 ? '' : 's'})
                          </span>
                        )}
                        {day.lifts.length > 0 && (
                          <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-300">
                            {day.lifts.length} lift{day.lifts.length === 1 ? '' : 's'} ·{' '}
                            {day.daySets} sets
                          </span>
                        )}
                        {day.weight && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-zinc-950 px-2 py-0.5 text-zinc-300">
                            <Scale className="h-3 w-3 text-sky-400" />
                            {day.weight.weight.toFixed(1)} lb
                          </span>
                        )}
                        {day.steps && day.steps.steps > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-zinc-950 px-2 py-0.5 text-zinc-300">
                            <Footprints className="h-3 w-3 text-emerald-400" />
                            {day.steps.steps.toLocaleString()}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenDay(day.date)}
                      className="flex shrink-0 items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-[11px] font-bold text-zinc-100 transition hover:bg-zinc-700 active:scale-95"
                    >
                      <span>Open Day</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-emerald-400" />
                    </button>
                  </div>

                  {/* Day's Meals */}
                  {filter !== 'workouts' && day.meals.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-zinc-400">
                        <Utensils className="h-3 w-3 text-emerald-400" />
                        <span>Meals Logged</span>
                      </p>
                      {day.meals.map((m) => (
                        <div
                          key={m.localId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950/80 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] font-bold text-zinc-300">
                                {m.payload.meal}
                              </span>
                              <span className="text-[10px] text-zinc-500">{m.payload.time}</span>
                            </div>
                            <p className="mt-0.5 truncate text-xs font-bold text-white">
                              {m.payload.name}
                            </p>
                            <p className="truncate text-[10px] text-zinc-500">
                              {m.payload.servingLabel}
                            </p>
                          </div>

                          <div className="shrink-0 text-right text-xs font-bold tabular-nums">
                            <p className="text-white">{m.payload.calories} kcal</p>
                            <p className="text-[11px] text-emerald-300">
                              {m.payload.protein}g P{' '}
                              <span className="text-zinc-500">
                                · {m.payload.carbs}C / {m.payload.fat}F
                              </span>
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Day's Workouts */}
                  {filter !== 'food' && day.lifts.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-zinc-400">
                        <Dumbbell className="h-3 w-3 text-sky-400" />
                        <span>Workouts Logged</span>
                      </p>
                      {day.lifts.map((l) => (
                        <div
                          key={l.localId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950/80 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <span
                              className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${getMuscleBadgeStyle(
                                l.payload.muscleGroup
                              )}`}
                            >
                              {l.payload.muscleGroup}
                            </span>
                            <p className="mt-0.5 truncate text-xs font-bold text-white">
                              {l.payload.exercise}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <span className="rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-extrabold tabular-nums text-zinc-200">
                              {l.payload.sets}×{l.payload.reps} @ {l.payload.weight} lb
                            </span>
                            {onEditLift && (
                              <button
                                type="button"
                                onClick={() => onEditLift(l)}
                                aria-label={`Edit ${l.payload.exercise}`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-sky-300"
                              >
                                <PenLine className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {onDeleteLift && (
                              <button
                                type="button"
                                onClick={() => onDeleteLift(l.localId)}
                                aria-label={`Delete ${l.payload.exercise}`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Day's Cardio / Activity Burns */}
                  {filter !== 'food' && day.burns.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {day.burns.map((b) => (
                        <span
                          key={b.localId}
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-200"
                        >
                          <Flame className="h-3 w-3 text-emerald-400" />
                          {b.payload.activity} {b.payload.durationMinutes}m ·{' '}
                          {b.payload.caloriesBurned} kcal burned
                        </span>
                      ))}
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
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

          {entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-14 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-800/80 text-zinc-400">
                <ClipboardList className="h-7 w-7" />
              </div>
              <h3 className="text-base font-bold text-white">No sets logged yet</h3>
              <p className="mt-1 max-w-xs text-sm text-zinc-400">
                Completed exercises from your Queue or ad-hoc entries will appear here.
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
                            {entry.payload.date} · {formatTime(entry.loggedAt)}
                          </span>
                        </div>
                        <h3 className="text-base font-bold leading-snug text-white">
                          {entry.payload.exercise}
                        </h3>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <div className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-1">
                          <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                          <span className={`text-[11px] font-semibold ${statusTextColor}`}>
                            {statusText}
                          </span>
                        </div>
                        {onEditLift && (
                          <button
                            type="button"
                            onClick={() => onEditLift(entry)}
                            aria-label={`Edit ${entry.payload.exercise}`}
                            title="Edit set"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-sky-300"
                          >
                            <PenLine className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {onDeleteLift && (
                          <button
                            type="button"
                            onClick={() => onDeleteLift(entry.localId)}
                            aria-label={`Delete ${entry.payload.exercise}`}
                            title="Delete set"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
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
        </>
      )}
    </div>
  );
};
