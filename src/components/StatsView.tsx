import React, { useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Check,
  Copy,
  Dumbbell,
  Flame,
  Footprints,
  RefreshCw,
  Sun,
  Syringe,
} from 'lucide-react';
import { getMuscleBadgeStyle } from '../config';
import type {
  DailyNutritionStat,
  NutritionLogEntry,
  SessionLogEntry,
  WeeklyStatsData,
} from '../types';

interface StatsViewProps {
  stats: WeeklyStatsData | null;
  nutritionLog: NutritionLogEntry[];
  locallyAuthoritativeDates?: string[];
  sessionLog: SessionLogEntry[];
  calorieTarget: number;
  proteinTarget: number;
  isMockMode: boolean;
  isSyncing: boolean;
  onRefresh: () => void;
  onCopyRecap: (text: string) => void;
  onSelectDate?: (dateIso: string) => void;
}

type RecapWindow = 'rolling7' | 'completedWeek';
type ChartMetric = 'protein' | 'calories';

function toLocalIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatShortDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { weekday: 'short' });
}

function formatShortRange(startIso: string, endIso: string): string {
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  };
  return `${fmt(startIso)} – ${fmt(endIso)}`;
}

function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0 lb';
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M lb`;
  if (vol >= 10_000) return `${(vol / 1000).toFixed(1)}k lb`;
  return `${Math.round(vol).toLocaleString()} lb`;
}

function buildDateWindow(mode: RecapWindow): string[] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dates: string[] = [];

  if (mode === 'completedWeek') {
    // Most recently completed Sunday–Saturday week
    const thisSunday = new Date(today);
    thisSunday.setDate(today.getDate() - today.getDay());
    const lastSunday = new Date(thisSunday);
    lastSunday.setDate(thisSunday.getDate() - 7);
    for (let i = 0; i < 7; i++) {
      const dt = new Date(lastSunday);
      dt.setDate(lastSunday.getDate() + i);
      dates.push(toLocalIso(dt));
    }
    return dates;
  }

  // Rolling last 7 days (including today)
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - i);
    dates.push(toLocalIso(dt));
  }
  return dates;
}

export const StatsView: React.FC<StatsViewProps> = ({
  stats,
  nutritionLog,
  locallyAuthoritativeDates = [],
  sessionLog,
  calorieTarget,
  proteinTarget,
  isMockMode,
  isSyncing,
  onRefresh,
  onCopyRecap,
  onSelectDate,
}) => {
  const isSunday = new Date().getDay() === 0;
  const [windowMode, setWindowMode] = useState<RecapWindow>(
    isSunday ? 'completedWeek' : 'rolling7'
  );
  const [chartMetric, setChartMetric] = useState<ChartMetric>('protein');
  const [copied, setCopied] = useState(false);

  // Merge Google Sheets dailyNutrition with local nutritionLog so recent logs appear immediately
  const dailyMap = useMemo(() => {
    const map = new Map<string, DailyNutritionStat>();

    if (stats?.dailyNutrition) {
      for (const day of stats.dailyNutrition) {
        map.set(day.date, { ...day });
      }
    }

    // Group local entries by date
    const localByDate = new Map<string, DailyNutritionStat>();
    for (const entry of nutritionLog) {
      const d = entry.payload.date;
      const cur = localByDate.get(d) ?? {
        date: d,
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        meals: 0,
      };
      cur.calories += entry.payload.calories;
      cur.protein += entry.payload.protein;
      cur.carbs += entry.payload.carbs;
      cur.fat += entry.payload.fat;
      cur.meals += 1;
      localByDate.set(d, cur);
    }

    // Prefer local totals whenever the date was locally modified or has >= meals than cached Sheets
    const authSet = new Set(locallyAuthoritativeDates);
    for (const d of authSet) {
      if (!localByDate.has(d)) {
        map.set(d, { date: d, calories: 0, protein: 0, carbs: 0, fat: 0, meals: 0 });
      }
    }

    for (const [date, localStat] of localByDate.entries()) {
      const sheetStat = map.get(date);
      if (!sheetStat || authSet.has(date) || localStat.meals >= sheetStat.meals) {
        map.set(date, localStat);
      }
    }

    return map;
  }, [stats?.dailyNutrition, nutritionLog, locallyAuthoritativeDates]);

  const windowDates = useMemo(() => buildDateWindow(windowMode), [windowMode]);

  const windowDays = useMemo(
    () =>
      windowDates.map(
        (date) =>
          dailyMap.get(date) ?? {
            date,
            calories: 0,
            protein: 0,
            carbs: 0,
            fat: 0,
            meals: 0,
          }
      ),
    [windowDates, dailyMap]
  );

  const recapSummary = useMemo(() => {
    const loggedDays = windowDays.filter((d) => d.meals > 0 || d.calories > 0);
    const count = loggedDays.length;
    if (count === 0) {
      return {
        loggedCount: 0,
        avgCalories: 0,
        avgProtein: 0,
        avgCarbs: 0,
        avgFat: 0,
        proteinHitDays: 0,
        calorieOnTargetDays: 0,
      };
    }

    let cal = 0;
    let pro = 0;
    let carbs = 0;
    let fat = 0;
    let proteinHitDays = 0;
    let calorieOnTargetDays = 0;

    for (const d of loggedDays) {
      cal += d.calories;
      pro += d.protein;
      carbs += d.carbs;
      fat += d.fat;
      if (d.protein >= proteinTarget) proteinHitDays += 1;
      if (d.calories <= calorieTarget + 100 && d.calories >= calorieTarget - 350) {
        calorieOnTargetDays += 1;
      }
    }

    return {
      loggedCount: count,
      avgCalories: Math.round(cal / count),
      avgProtein: Math.round(pro / count),
      avgCarbs: Math.round(carbs / count),
      avgFat: Math.round(fat / count),
      proteinHitDays,
      calorieOnTargetDays,
    };
  }, [windowDays, proteinTarget, calorieTarget]);

  const recentWeeks = useMemo(() => {
    if (!stats?.weeks?.length) return [];
    return [...stats.weeks].reverse().slice(0, 6);
  }, [stats?.weeks]);

  const maxWeeklySets = useMemo(() => {
    let max = 1;
    for (const w of recentWeeks) {
      if (w.totalSets > max) max = w.totalSets;
    }
    return max;
  }, [recentWeeks]);

  const chartMax = useMemo(() => {
    const target = chartMetric === 'protein' ? proteinTarget : calorieTarget;
    let max = target * 1.15;
    for (const d of windowDays) {
      const val = chartMetric === 'protein' ? d.protein : d.calories;
      if (val > max) max = val * 1.08;
    }
    return Math.max(1, max);
  }, [windowDays, chartMetric, proteinTarget, calorieTarget]);

  const targetLinePct = Math.min(
    95,
    Math.round(
      ((chartMetric === 'protein' ? proteinTarget : calorieTarget) / chartMax) * 100
    )
  );

  const handleCopyRecap = () => {
    const rangeLabel = formatShortRange(windowDates[0], windowDates[6]);
    const latestWeek = recentWeeks[0];
    const lines = [
      `LiftLog Sunday Weekly Recap (${rangeLabel})`,
      `• Nutrition (${recapSummary.loggedCount}/7 days logged): Avg ${recapSummary.avgCalories.toLocaleString()} kcal (target ${calorieTarget.toLocaleString()}) | Avg Protein ${recapSummary.avgProtein}g (target ${proteinTarget}g, hit ${recapSummary.proteinHitDays}/${recapSummary.loggedCount || 7} days) | Avg ${recapSummary.avgCarbs}g C / ${recapSummary.avgFat}g F`,
    ];

    if (latestWeek) {
      lines.push(
        `• Lifting (${latestWeek.week}): ${latestWeek.liftingDays} days · ${latestWeek.totalSets} sets · ${formatCompactVolume(latestWeek.totalVolume)} · Runs: ${latestWeek.totalMiles.toFixed(2)} mi · Avg Wt: ${latestWeek.avgWeight || '—'} · Reta: ${latestWeek.retaDose || '—'}`
      );
    } else if (sessionLog.length > 0) {
      const localSets = sessionLog.reduce((s, e) => s + e.payload.sets, 0);
      lines.push(`• Local Session Log: ${localSets} sets across ${sessionLog.length} entries`);
    }

    onCopyRecap(lines.join('\n'));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="space-y-4">
      {/* Sunday Morning Nutrition Recap Spotlight */}
      <section className="rounded-2xl border border-emerald-500/35 bg-gradient-to-b from-emerald-500/10 via-zinc-900/95 to-zinc-900/95 p-4 shadow-lg shadow-black/40">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Sun className="h-4 w-4 text-amber-300" />
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                Sunday Nutrition Recap
              </span>
            </div>
            <h2 className="mt-0.5 text-lg font-extrabold tracking-tight text-white">
              {formatShortRange(windowDates[0], windowDates[6])}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleCopyRecap}
            className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-950/90 px-3 text-xs font-bold text-zinc-100 transition active:scale-95"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-300">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-zinc-400" />
                <span>Copy Recap</span>
              </>
            )}
          </button>
        </div>

        {/* Window Toggle: Last 7 Days vs Completed Sun–Sat Week */}
        <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/80 p-1">
          <button
            type="button"
            onClick={() => setWindowMode('rolling7')}
            className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
              windowMode === 'rolling7'
                ? 'bg-emerald-500 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Last 7 Days
          </button>
          <button
            type="button"
            onClick={() => setWindowMode('completedWeek')}
            className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
              windowMode === 'completedWeek'
                ? 'bg-emerald-500 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Last Week (Sun–Sat)
          </button>
        </div>

        {/* 2x2 Nutrition Recap Stats */}
        <div className="mt-3.5 grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/85 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Avg Calories
            </p>
            <p className="mt-0.5 text-xl font-extrabold tabular-nums text-white">
              {recapSummary.loggedCount > 0
                ? recapSummary.avgCalories.toLocaleString()
                : '—'}{' '}
              <span className="text-[11px] font-semibold text-zinc-500">
                / {calorieTarget.toLocaleString()}
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
              Avg Protein
            </p>
            <p className="mt-0.5 text-xl font-extrabold tabular-nums text-emerald-300">
              {recapSummary.loggedCount > 0 ? `${recapSummary.avgProtein}g` : '—'}{' '}
              <span className="text-[11px] font-semibold text-zinc-500">
                / {proteinTarget}g
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/85 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Protein Goal Hit
            </p>
            <p className="mt-0.5 text-lg font-extrabold tabular-nums text-white">
              {recapSummary.proteinHitDays}{' '}
              <span className="text-xs font-semibold text-zinc-500">
                / {recapSummary.loggedCount || 7} days
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/85 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Avg Carbs / Fat
            </p>
            <p className="mt-0.5 text-lg font-extrabold tabular-nums text-white">
              {recapSummary.loggedCount > 0 ? (
                <>
                  <span className="text-sky-300">{recapSummary.avgCarbs}g</span>
                  <span className="mx-1 text-zinc-600">·</span>
                  <span className="text-amber-300">{recapSummary.avgFat}g</span>
                </>
              ) : (
                '—'
              )}
            </p>
          </div>
        </div>

        {/* 7-Day Visual Bar Chart */}
        <div className="mt-4 rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-3">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              7-Day Trend
            </span>
            <div className="flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5">
              <button
                type="button"
                onClick={() => setChartMetric('protein')}
                className={`rounded-md px-2.5 py-1 text-[10px] font-bold ${
                  chartMetric === 'protein'
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'text-zinc-400'
                }`}
              >
                Protein (g)
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('calories')}
                className={`rounded-md px-2.5 py-1 text-[10px] font-bold ${
                  chartMetric === 'calories'
                    ? 'bg-zinc-200 text-zinc-950'
                    : 'text-zinc-400'
                }`}
              >
                Calories
              </button>
            </div>
          </div>

          <div className="relative h-32 pt-4">
            {/* Dashed Target Reference Line */}
            <div
              className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-emerald-400/45"
              style={{ bottom: `calc(${targetLinePct}% * 0.78 + 20px)` }}
            >
              <span className="absolute -top-3.5 right-0 rounded bg-zinc-950/90 px-1 text-[9px] font-bold text-emerald-400">
                Target {chartMetric === 'protein' ? `${proteinTarget}g` : calorieTarget}
              </span>
            </div>

            <div className="grid h-full grid-cols-7 items-end gap-1.5">
              {windowDays.map((day) => {
                const value = chartMetric === 'protein' ? day.protein : day.calories;
                const heightPct = value > 0 ? Math.max(8, Math.round((value / chartMax) * 100)) : 4;
                const hitProtein = day.protein >= proteinTarget;
                const overCals = day.calories > calorieTarget + 100;

                const barColor =
                  value === 0
                    ? 'bg-zinc-800'
                    : chartMetric === 'protein'
                      ? hitProtein
                        ? 'bg-emerald-500'
                        : 'bg-emerald-500/45'
                      : overCals
                        ? 'bg-amber-400'
                        : 'bg-zinc-200';

                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => onSelectDate?.(day.date)}
                    title={`Open log for ${day.date}`}
                    className="flex h-full flex-col items-center justify-end gap-1 rounded-lg transition hover:bg-zinc-900/80 active:scale-95"
                  >
                    <span className="text-[9px] font-bold tabular-nums text-zinc-400">
                      {value > 0
                        ? chartMetric === 'calories' && value >= 1000
                          ? `${(value / 1000).toFixed(1)}k`
                          : value
                        : '·'}
                    </span>
                    <div className="flex h-20 w-full items-end justify-center">
                      <div
                        className={`w-full max-w-[26px] rounded-t-md transition-all duration-300 ${barColor}`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-semibold text-zinc-400">
                      {formatShortDay(day.date).slice(0, 3)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Notice if Live Sheet Stats haven't been synced yet */}
      {!stats && !isMockMode && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/90 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-zinc-200">Connect full Google Sheet stats</p>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              Update your Apps Script with the latest Code.gs and tap Sync to pull weekly lifting
              totals, PRs, and Retatrutide history.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isSyncing}
            className="flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold text-zinc-950 active:scale-95 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
        </div>
      )}

      {/* Overall Tracker KPIs from Dashboard & PRs */}
      {stats && (
        <section className="grid grid-cols-2 gap-2.5">
          <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5">
            <div className="flex items-center gap-1.5 text-zinc-400">
              <Dumbbell className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-[10px] font-bold uppercase tracking-wider">Lifting Days</span>
            </div>
            <p className="mt-1 text-2xl font-extrabold tabular-nums text-white">
              {stats.totals.liftingDays}
            </p>
            <p className="text-[11px] text-zinc-500">
              {stats.totals.exercisesLogged} exercises logged
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5">
            <div className="flex items-center gap-1.5 text-zinc-400">
              <Syringe className="h-3.5 w-3.5 text-sky-400" />
              <span className="text-[10px] font-bold uppercase tracking-wider">Reta Dose</span>
            </div>
            <p className="mt-1 truncate text-xl font-extrabold text-white">
              {stats.totals.currentRetaDose || '—'}
            </p>
            <p className="text-[11px] text-zinc-500">
              {stats.totals.cardioSessions} cardio sessions
            </p>
          </div>
        </section>
      )}

      {/* Weekly Lifting Breakdown */}
      {recentWeeks.length > 0 && (
        <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/95 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-200">
                Weekly Training Stats
              </h3>
            </div>
            <span className="text-[11px] font-semibold text-zinc-500">Sets &amp; Volume</span>
          </div>

          <div className="space-y-3">
            {recentWeeks.map((w) => {
              const barPct = Math.max(4, Math.round((w.totalSets / maxWeeklySets) * 100));
              const isCurrent = stats?.currentWeekTab === w.week;
              return (
                <div
                  key={w.week}
                  className={`rounded-xl border p-3 ${
                    isCurrent
                      ? 'border-emerald-500/35 bg-emerald-500/5'
                      : 'border-zinc-800/80 bg-zinc-950/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-white">{w.week}</span>
                      {isCurrent && (
                        <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                          Current
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-extrabold tabular-nums text-emerald-300">
                      {w.totalSets} sets · {formatCompactVolume(w.totalVolume)}
                    </span>
                  </div>

                  {/* Sets progress bar */}
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                    <span className="inline-flex items-center gap-1">
                      <Flame className="h-3 w-3 text-zinc-500" />
                      {w.liftingDays} lift day{w.liftingDays === 1 ? '' : 's'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Footprints className="h-3 w-3 text-zinc-500" />
                      {w.totalMiles.toFixed(2)} mi ({w.runningSessions})
                    </span>
                    {w.avgWeight && w.avgWeight !== '—' && (
                      <span>Wt: {w.avgWeight}</span>
                    )}
                    {w.retaDose && w.retaDose !== 'Pending' && (
                      <span className="text-sky-300/90">Reta: {w.retaDose}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Personal Records */}
      {stats && stats.prs.length > 0 && (
        <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/95 p-4">
          <div className="mb-3 flex items-center gap-2">
            <Award className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-200">
              Personal Records
            </h3>
          </div>

          <div className="space-y-2">
            {stats.prs.slice(0, 10).map((pr) => (
              <div
                key={`${pr.exercise}-${pr.dateAchieved}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950/75 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-white">{pr.exercise}</p>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getMuscleBadgeStyle(
                        pr.muscleGroup
                      )}`}
                    >
                      {pr.muscleGroup}
                    </span>
                    <span className="text-[11px] text-zinc-500">
                      {pr.setsReps} · {pr.dateAchieved}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-extrabold tabular-nums text-emerald-300">
                  {pr.bestWeight}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
