import React, { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Check,
  Copy,
  Dumbbell,
  Flame,
  Footprints,
  RefreshCw,
  Scale,
  Sun,
  Syringe,
} from 'lucide-react';
import { getMuscleBadgeStyle } from '../config';
import type {
  DailyNutritionStat,
  NutritionLogEntry,
  SessionLogEntry,
  WeeklyStatsData,
  WeightLogEntry,
} from '../types';
import {
  formatShortDay,
  formatShortRange,
  round1,
  shiftIsoDate,
  toLocalISO,
} from '../utils/date';
import { calculateAdaptiveTdee } from '../utils/tdee';

interface StatsViewProps {
  stats: WeeklyStatsData | null;
  nutritionLog: NutritionLogEntry[];
  locallyAuthoritativeDates?: string[];
  sessionLog: SessionLogEntry[];
  weightLog?: WeightLogEntry[];
  calorieTarget: number;
  proteinTarget: number;
  showMedicationTracking?: boolean;
  isMockMode: boolean;
  isSyncing: boolean;
  onRefresh: () => void;
  onCopyRecap: (text: string) => void;
  onSelectDate?: (dateIso: string) => void;
  onApplyCalorieTarget?: (nextCalories: number) => void;
}

type RecapWindow = 'rolling7' | 'completedWeek';
type ChartMetric = 'protein' | 'calories';
type WeightRangeDays = 14 | 30 | 90;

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
      dates.push(toLocalISO(dt));
    }
    return dates;
  }

  // Rolling last 7 days (including today)
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(today);
    dt.setDate(today.getDate() - i);
    dates.push(toLocalISO(dt));
  }
  return dates;
}

export const StatsView: React.FC<StatsViewProps> = ({
  stats,
  nutritionLog,
  locallyAuthoritativeDates = [],
  sessionLog,
  weightLog = [],
  calorieTarget,
  proteinTarget,
  showMedicationTracking = false,
  isMockMode,
  isSyncing,
  onRefresh,
  onCopyRecap,
  onSelectDate,
  onApplyCalorieTarget,
}) => {
  const isSunday = new Date().getDay() === 0;
  const [windowMode, setWindowMode] = useState<RecapWindow>(
    isSunday ? 'completedWeek' : 'rolling7'
  );
  const [chartMetric, setChartMetric] = useState<ChartMetric>('protein');
  const [weightRange, setWeightRange] = useState<WeightRangeDays>(30);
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
      cur.calories = Math.round(cur.calories + entry.payload.calories);
      cur.protein = round1(cur.protein + entry.payload.protein);
      cur.carbs = round1(cur.carbs + entry.payload.carbs);
      cur.fat = round1(cur.fat + entry.payload.fat);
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

  // Rolling 7-day smoothed body-weight trend data across 14 / 30 / 90 days
  const weightTrend = useMemo(() => {
    const todayIso = toLocalISO(new Date());
    const cutoffIso = shiftIsoDate(todayIso, -(weightRange - 1));
    const lookbackIso = shiftIsoDate(cutoffIso, -7);

    const byDate = new Map<string, number>();
    for (const w of weightLog) {
      if (w.date >= lookbackIso && w.weight > 60 && w.weight < 500) {
        byDate.set(w.date, w.weight);
      }
    }
    if (stats?.latestWeight && stats.latestWeight.date >= lookbackIso && !byDate.has(stats.latestWeight.date)) {
      byDate.set(stats.latestWeight.date, stats.latestWeight.weight);
    }

    const sortedAll = Array.from(byDate.entries())
      .map(([date, weight]) => ({ date, weight }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const inWindow = sortedAll.filter((pt) => pt.date >= cutoffIso);
    if (inWindow.length < 2) {
      return null;
    }

    const points = inWindow.map((pt) => {
      const windowStart = shiftIsoDate(pt.date, -6);
      const windowSamples = sortedAll.filter(
        (s) => s.date >= windowStart && s.date <= pt.date
      );
      const rollingAvg =
        windowSamples.reduce((sum, s) => sum + s.weight, 0) / windowSamples.length;
      return {
        date: pt.date,
        weight: round1(pt.weight),
        rollingAvg: round1(rollingAvg),
      };
    });

    const minWt = Math.min(...points.map((p) => Math.min(p.weight, p.rollingAvg))) - 0.8;
    const maxWt = Math.max(...points.map((p) => Math.max(p.weight, p.rollingAvg))) + 0.8;
    const span = Math.max(1.5, maxWt - minWt);

    const first = points[0];
    const last = points[points.length - 1];
    const totalDelta = round1(last.rollingAvg - first.rollingAvg);
    const daySpan = Math.max(
      1,
      (new Date(last.date).getTime() - new Date(first.date).getTime()) / 86_400_000
    );
    const weeklyRate = round1((totalDelta / daySpan) * 7);

    const svgWidth = 320;
    const svgHeight = 96;
    const coords = points.map((p, idx) => {
      const x =
        points.length === 1
          ? svgWidth / 2
          : 10 + (idx / (points.length - 1)) * (svgWidth - 20);
      const yRaw = svgHeight - 10 - ((p.weight - minWt) / span) * (svgHeight - 20);
      const yAvg = svgHeight - 10 - ((p.rollingAvg - minWt) / span) * (svgHeight - 20);
      return { ...p, x, yRaw, yAvg };
    });

    const avgPath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.yAvg.toFixed(1)}`)
      .join(' ');

    return {
      points: coords,
      avgPath,
      first,
      last,
      totalDelta,
      weeklyRate,
      minLabel: round1(minWt + 0.8),
      maxLabel: round1(maxWt - 0.8),
    };
  }, [stats?.latestWeight, weightLog, weightRange]);

  const adaptiveTdee = useMemo(
    () =>
      calculateAdaptiveTdee({
        dailyNutrition: Array.from(dailyMap.values()),
        weightLog,
        windowDays: 14,
      }),
    [dailyMap, weightLog]
  );

  const hasActiveRetaDose = Boolean(
    showMedicationTracking &&
      stats?.totals.currentRetaDose &&
      stats.totals.currentRetaDose !== '—' &&
      stats.totals.currentRetaDose.toLowerCase() !== 'pending'
  );

  const handleCopyRecap = () => {
    const rangeLabel = formatShortRange(windowDates[0], windowDates[6]);
    const latestWeek = recentWeeks[0];
    const lines = [
      `LiftLog Sunday Weekly Recap (${rangeLabel})`,
      `• Nutrition (${recapSummary.loggedCount}/7 days logged): Avg ${recapSummary.avgCalories.toLocaleString()} kcal (target ${calorieTarget.toLocaleString()}) | Avg Protein ${recapSummary.avgProtein}g (target ${proteinTarget}g, hit ${recapSummary.proteinHitDays}/${recapSummary.loggedCount || 7} days) | Avg ${recapSummary.avgCarbs}g C / ${recapSummary.avgFat}g F`,
    ];

    if (latestWeek) {
      const medSuffix =
        showMedicationTracking && latestWeek.retaDose && latestWeek.retaDose !== '—'
          ? ` · Med: ${latestWeek.retaDose}`
          : '';
      lines.push(
        `• Lifting (${latestWeek.week}): ${latestWeek.liftingDays} days · ${latestWeek.totalSets} sets · ${formatCompactVolume(latestWeek.totalVolume)} · Runs: ${latestWeek.totalMiles.toFixed(2)} mi · Avg Wt: ${latestWeek.avgWeight || '—'}${medSuffix}`
      );
    } else if (sessionLog.length > 0) {
      const localSets = sessionLog.reduce((s, e) => s + e.payload.sets, 0);
      lines.push(`• Local Session Log: ${localSets} sets across ${sessionLog.length} entries`);
    }
    if (adaptiveTdee) {
      lines.push(
        `• Adaptive TDEE (${adaptiveTdee.windowDays}d): ~${adaptiveTdee.estimatedTdee.toLocaleString()} kcal/day (avg intake ${adaptiveTdee.avgDailyCalories.toLocaleString()} kcal, weight rate ${adaptiveTdee.weeklyWeightChangeLb > 0 ? '+' : ''}${adaptiveTdee.weeklyWeightChangeLb} lb/wk)`
      );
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
                          : round1(value)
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
              totals and PR history.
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

      {/* MacroFactor-Style Adaptive TDEE Card */}
      <section className="rounded-2xl border border-emerald-500/30 bg-zinc-900/95 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-200">
                Adaptive TDEE
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              True maintenance calories from your weight trend vs. daily intake
            </p>
          </div>
          {adaptiveTdee && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                adaptiveTdee.confidence === 'high'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : adaptiveTdee.confidence === 'medium'
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {adaptiveTdee.confidence} conf
            </span>
          )}
        </div>

        {adaptiveTdee ? (
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-center">
                <p className="text-[9px] font-bold uppercase text-emerald-300">Est. TDEE</p>
                <p className="mt-0.5 text-lg font-black tabular-nums text-white">
                  {adaptiveTdee.estimatedTdee.toLocaleString()}
                </p>
                <p className="text-[10px] text-zinc-400">kcal / day</p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 text-center">
                <p className="text-[9px] font-bold uppercase text-zinc-400">Avg Intake</p>
                <p className="mt-0.5 text-lg font-black tabular-nums text-zinc-100">
                  {adaptiveTdee.avgDailyCalories.toLocaleString()}
                </p>
                <p className="text-[10px] text-zinc-500">{adaptiveTdee.loggedCalorieDays}d logged</p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 text-center">
                <p className="text-[9px] font-bold uppercase text-zinc-400">Weight Rate</p>
                <p
                  className={`mt-0.5 text-lg font-black tabular-nums ${
                    adaptiveTdee.weeklyWeightChangeLb <= 0 ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {adaptiveTdee.weeklyWeightChangeLb > 0 ? '+' : ''}
                  {adaptiveTdee.weeklyWeightChangeLb}
                </p>
                <p className="text-[10px] text-zinc-500">lb / wk</p>
              </div>
            </div>

            {onApplyCalorieTarget && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Tap to Apply Recommended Daily Target
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { key: 'cut', label: 'Cut', val: adaptiveTdee.recommendedCalories.cut },
                      {
                        key: 'maintain',
                        label: 'Maintain',
                        val: adaptiveTdee.recommendedCalories.maintain,
                      },
                      { key: 'bulk', label: 'Lean Bulk', val: adaptiveTdee.recommendedCalories.bulk },
                    ] as const
                  ).map((opt) => {
                    const isCurrent = Math.abs(calorieTarget - opt.val) <= 15;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => onApplyCalorieTarget(opt.val)}
                        className={`rounded-xl border px-2 py-2 text-center transition active:scale-95 ${
                          isCurrent
                            ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-200 hover:border-emerald-500/40'
                        }`}
                      >
                        <p className="text-[10px] font-bold uppercase text-zinc-400">{opt.label}</p>
                        <p className="text-xs font-extrabold tabular-nums">
                          {opt.val.toLocaleString()} kcal
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="mt-2.5 rounded-xl border border-zinc-800/80 bg-zinc-950/75 px-3 py-2.5 text-xs leading-relaxed text-zinc-400">
            Log at least <strong className="text-zinc-200">4 morning weigh-ins</strong> and{' '}
            <strong className="text-zinc-200">5 days of meals</strong> across a 7–14 day span to
            unlock your adaptive maintenance calorie estimate.
          </p>
        )}
      </section>

      {/* Body-Weight & 7-Day Moving Average Trend Chart */}
      {weightTrend && (
        <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/95 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <Scale className="h-4 w-4 text-sky-400" />
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-200">
                  Weight Trend (7d Avg)
                </h3>
              </div>
              <p className="mt-0.5 text-xs tabular-nums text-zinc-400">
                7d avg <strong className="text-white">{weightTrend.last.rollingAvg} lb</strong> ·{' '}
                <span
                  className={
                    weightTrend.totalDelta <= 0 ? 'font-bold text-emerald-300' : 'font-bold text-amber-300'
                  }
                >
                  {weightTrend.totalDelta > 0 ? '+' : ''}
                  {weightTrend.totalDelta} lb ({weightTrend.weeklyRate > 0 ? '+' : ''}
                  {weightTrend.weeklyRate} lb/wk)
                </span>
              </p>
            </div>

            <div className="flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
              {([14, 30, 90] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setWeightRange(d)}
                  className={`rounded-md px-2 py-1 text-[10px] font-extrabold tabular-nums ${
                    weightRange === d ? 'bg-sky-500 text-zinc-950' : 'text-zinc-400'
                  }`}
                >
                  {d}d
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 rounded-xl border border-zinc-800/80 bg-zinc-950/90 p-2.5">
            <svg viewBox="0 0 320 96" className="h-24 w-full overflow-visible">
              <line x1="10" y1="14" x2="310" y2="14" stroke="#27272a" strokeDasharray="3 3" />
              <line x1="10" y1="84" x2="310" y2="84" stroke="#27272a" strokeDasharray="3 3" />
              <path
                d={weightTrend.avgPath}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {weightTrend.points.map((pt) => (
                <circle
                  key={pt.date}
                  cx={pt.x}
                  cy={pt.yRaw}
                  r="2.4"
                  fill="#a1a1aa"
                  opacity="0.65"
                />
              ))}
              <circle
                cx={weightTrend.points[weightTrend.points.length - 1].x}
                cy={weightTrend.points[weightTrend.points.length - 1].yAvg}
                r="4"
                fill="#10b981"
              />
            </svg>
            <div className="mt-1 flex items-center justify-between text-[10px] font-semibold tabular-nums text-zinc-500">
              <span>
                {weightTrend.first.date} ({weightTrend.first.weight} lb)
              </span>
              <span className="text-sky-300">Solid line = smoothed 7d avg</span>
              <span>
                {weightTrend.last.date} ({weightTrend.last.weight} lb)
              </span>
            </div>
          </div>
        </section>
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

          {hasActiveRetaDose ? (
            <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5">
              <div className="flex items-center gap-1.5 text-zinc-400">
                <Syringe className="h-3.5 w-3.5 text-sky-400" />
                <span className="text-[10px] font-bold uppercase tracking-wider">Reta Dose</span>
              </div>
              <p className="mt-1 truncate text-xl font-extrabold text-white">
                {stats.totals.currentRetaDose}
              </p>
              <p className="text-[11px] text-zinc-500">
                {stats.totals.cardioSessions} cardio sessions
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5">
              <div className="flex items-center gap-1.5 text-zinc-400">
                <Footprints className="h-3.5 w-3.5 text-sky-400" />
                <span className="text-[10px] font-bold uppercase tracking-wider">Cardio &amp; Runs</span>
              </div>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-white">
                {stats.totals.cardioSessions}
              </p>
              <p className="text-[11px] text-zinc-500">
                {stats.latestWeight ? `Latest wt: ${stats.latestWeight.weight} lb` : 'Sessions logged'}
              </p>
            </div>
          )}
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
                    {showMedicationTracking && w.retaDose && w.retaDose !== 'Pending' && (
                      <span className="text-sky-300/90">Med: {w.retaDose}</span>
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
