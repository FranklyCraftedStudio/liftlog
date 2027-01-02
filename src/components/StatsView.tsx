import React, { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Check,
  ClipboardCheck,
  Copy,
  Dumbbell,
  Flame,
  Footprints,
  RefreshCw,
  Scale,
  ShieldCheck,
  Sun,
  Syringe,
} from 'lucide-react';
import { getMuscleBadgeStyle } from '../config';
import type {
  DailyNutritionStat,
  FitnessGoal,
  MedicationLogEntry,
  MedicationLogPayload,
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
import { calculateAdaptiveTdee, buildWeeklyCheckIn } from '../utils/tdee';
import { computeMusclePreservation } from '../utils/bodycomp';
import { getExerciseHistorySessions } from '../utils/pr';
import { MedicationTracker } from './MedicationTracker';
import { SortableGroup, SortableItem } from './Sortable';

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
  onApplyProteinTarget?: (nextProtein: number) => void;
  medicationLog?: MedicationLogEntry[];
  medicationName?: string;
  medicationCadenceDays?: number;
  fitnessGoal?: FitnessGoal;
  todayIso?: string;
  hapticsEnabled?: boolean;
  onLogMedication?: (payload: Omit<MedicationLogPayload, 'type'>) => void;
  onDeleteMedication?: (entry: MedicationLogEntry) => void;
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
  onApplyProteinTarget,
  medicationLog = [],
  medicationName = 'Retatrutide',
  medicationCadenceDays = 7,
  fitnessGoal = 'maintain',
  todayIso,
  hapticsEnabled = true,
  onLogMedication,
  onDeleteMedication,
}) => {
  const isSunday = new Date().getDay() === 0;
  const todayIsoResolved = todayIso ?? toLocalISO(new Date());
  const [windowMode, setWindowMode] = useState<RecapWindow>(
    isSunday ? 'completedWeek' : 'rolling7'
  );
  const [chartMetric, setChartMetric] = useState<ChartMetric>('protein');
  const [weightRange, setWeightRange] = useState<WeightRangeDays>(30);
  const [copied, setCopied] = useState(false);
  const [progressExercise, setProgressExercise] = useState('');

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
        todayIso: todayIsoResolved,
      }),
    [dailyMap, weightLog, todayIsoResolved]
  );

  const weeklyCheckIn = useMemo(
    () =>
      buildWeeklyCheckIn({
        dailyNutrition: Array.from(dailyMap.values()),
        weightLog,
        proteinTarget,
        calorieTarget,
        goal: fitnessGoal,
        todayIso: todayIsoResolved,
      }),
    [dailyMap, weightLog, proteinTarget, calorieTarget, fitnessGoal, todayIsoResolved]
  );

  const musclePreservation = useMemo(
    () =>
      computeMusclePreservation({
        weightLog,
        dailyNutrition: Array.from(dailyMap.values()),
        sessionLog,
        proteinTarget,
        calorieTarget,
        todayIso: todayIsoResolved,
      }),
    [weightLog, dailyMap, sessionLog, proteinTarget, calorieTarget, todayIsoResolved]
  );

  // ---- Per-exercise progress chart ----
  const progressExercises = useMemo(() => {
    const latestByExercise = new Map<string, string>();
    for (const e of sessionLog) {
      const name = e.payload.exercise?.trim();
      if (!name) continue;
      const prev = latestByExercise.get(name);
      if (!prev || e.payload.date > prev) latestByExercise.set(name, e.payload.date);
    }
    return Array.from(latestByExercise.entries())
      .sort((a, b) => b[1].localeCompare(a[1]))
      .map(([name]) => name);
  }, [sessionLog]);

  const activeProgressExercise =
    progressExercise && progressExercises.includes(progressExercise)
      ? progressExercise
      : progressExercises[0] ?? '';

  const progressHistory = useMemo(
    () =>
      activeProgressExercise
        ? getExerciseHistorySessions(sessionLog, activeProgressExercise, 16)
        : [],
    [sessionLog, activeProgressExercise]
  );

  const progressChart = useMemo(() => {
    const points = [...progressHistory].reverse();
    if (points.length === 0) return null;
    const width = 320;
    const height = 110;
    const padX = 10;
    const padTop = 14;
    const padBottom = 20;
    const values = points.map((p) => p.est1Rm || p.topWeight || 0);
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const min = Math.max(0, minVal * 0.9);
    const max = Math.max(min + 1, maxVal * 1.05);
    const coords = points.map((p, idx) => {
      const val = p.est1Rm || p.topWeight || 0;
      return {
        ...p,
        value: val,
        x:
          points.length === 1
            ? width / 2
            : padX + (idx / (points.length - 1)) * (width - padX * 2),
        y: height - padBottom - ((val - min) / (max - min)) * (height - padTop - padBottom),
      };
    });
    const path = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const first = points[0];
    const last = points[points.length - 1];
    const delta = round1((last.est1Rm || 0) - (first.est1Rm || 0));
    return { width, height, coords, path, first, last, delta };
  }, [progressHistory]);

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
    <SortableGroup scope="stats-cards" hapticsEnabled={hapticsEnabled} className="gap-4">
      {/* Sunday Morning Nutrition Recap Spotlight */}
      <SortableItem id="recap">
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
      </SortableItem>

      {/* MacroFactor-style Weekly Check-In */}
      <SortableItem id="checkin">
      <section
        className={`rounded-2xl border p-4 ${
          weeklyCheckIn.status === 'on_track'
            ? 'border-emerald-500/35 bg-zinc-900/95'
            : weeklyCheckIn.status === 'low_data'
              ? 'border-zinc-700 bg-zinc-900/95'
              : 'border-amber-500/40 bg-zinc-900/95'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <ClipboardCheck className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-200">
                Weekly Check-In
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {weeklyCheckIn.weekStart} → {weeklyCheckIn.weekEnd} ·{' '}
              {fitnessGoal === 'cut'
                ? 'Cutting'
                : fitnessGoal === 'bulk'
                  ? 'Lean gaining'
                  : 'Maintaining'}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${
              weeklyCheckIn.status === 'on_track'
                ? 'bg-emerald-500/20 text-emerald-300'
                : weeklyCheckIn.status === 'low_data'
                  ? 'bg-zinc-800 text-zinc-400'
                  : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            {weeklyCheckIn.status === 'low_data'
              ? 'Needs data'
              : weeklyCheckIn.status === 'on_track'
                ? 'On track'
                : 'Adjust'}
          </span>
        </div>

        <p className="mt-2 text-sm font-extrabold leading-snug text-white">
          {weeklyCheckIn.headline}
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
          {weeklyCheckIn.detail}
        </p>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Logged
            </p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums text-white">
              {weeklyCheckIn.loggedNutritionDays}
              <span className="text-[10px] font-semibold text-zinc-500">/7 days</span>
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Avg intake
            </p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums text-white">
              {weeklyCheckIn.avgCalories > 0
                ? weeklyCheckIn.avgCalories.toLocaleString()
                : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Avg protein
            </p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums text-emerald-300">
              {weeklyCheckIn.avgProtein > 0 ? `${weeklyCheckIn.avgProtein}g` : '—'}
              <span className="text-[10px] font-semibold text-zinc-500">
                {' '}
                · {weeklyCheckIn.proteinHitDays}d hit
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Weight trend
            </p>
            <p
              className={`mt-0.5 text-sm font-extrabold tabular-nums ${
                (weeklyCheckIn.weeklyWeightChangeLb ?? 0) <= 0
                  ? 'text-emerald-300'
                  : 'text-amber-300'
              }`}
            >
              {weeklyCheckIn.weeklyWeightChangeLb !== null
                ? `${weeklyCheckIn.weeklyWeightChangeLb > 0 ? '+' : ''}${weeklyCheckIn.weeklyWeightChangeLb} lb/wk`
                : '—'}
              <span className="text-[10px] font-semibold text-zinc-500">
                {' '}
                · {weeklyCheckIn.weightEntries} wt
              </span>
            </p>
          </div>
        </div>

        {(weeklyCheckIn.calorieAdjustment !== 0 ||
          (onApplyProteinTarget &&
            weeklyCheckIn.suggestedProteinTarget > weeklyCheckIn.proteinTarget)) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {weeklyCheckIn.calorieAdjustment !== 0 && onApplyCalorieTarget && (
              <button
                type="button"
                onClick={() => onApplyCalorieTarget(weeklyCheckIn.suggestedCalorieTarget)}
                className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold text-zinc-950 transition active:scale-95"
              >
                <Check className="h-3.5 w-3.5" strokeWidth={3} />
                <span>
                  Apply {weeklyCheckIn.calorieAdjustment > 0 ? '+' : ''}
                  {weeklyCheckIn.calorieAdjustment} kcal →{' '}
                  {weeklyCheckIn.suggestedCalorieTarget.toLocaleString()} kcal
                </span>
              </button>
            )}
            {onApplyProteinTarget &&
              weeklyCheckIn.suggestedProteinTarget > weeklyCheckIn.proteinTarget && (
                <button
                  type="button"
                  onClick={() => onApplyProteinTarget(weeklyCheckIn.suggestedProteinTarget)}
                  className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-extrabold text-emerald-300 transition active:scale-95"
                >
                  <span>Raise protein → {weeklyCheckIn.suggestedProteinTarget}g</span>
                </button>
              )}
          </div>
        )}
        {weeklyCheckIn.daysSinceWeighIn !== null && weeklyCheckIn.daysSinceWeighIn >= 3 && (
          <p className="mt-2 text-[10px] font-semibold text-amber-300/90">
            Last weigh-in was {weeklyCheckIn.daysSinceWeighIn} days ago — morning weigh-ins keep
            TDEE estimates accurate.
          </p>
        )}
      </section>
      </SortableItem>

      {/* Notice if Live Sheet Stats haven't been synced yet */}
      {!stats && !isMockMode && (
        <SortableItem id="sheet-notice">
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
        </SortableItem>
      )}

      {/* MacroFactor-Style Adaptive TDEE Card */}
      <SortableItem id="tdee">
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
                <p className="text-[10px] text-zinc-500">
                  {adaptiveTdee.loggedCalorieDays}d logged
                  {adaptiveTdee.incompleteDaysSkipped > 0
                    ? ` · ${adaptiveTdee.incompleteDaysSkipped} partial skipped`
                    : ''}
                </p>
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
      </SortableItem>

      {/* Muscle Preservation Dashboard */}
      <SortableItem id="muscle">
      <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/95 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-200">
                Muscle Preservation
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              Protein, training stimulus and weight-trend safety score
            </p>
          </div>
          <div className="text-right">
            <p
              className={`text-2xl font-black leading-none tabular-nums ${
                musclePreservation.status === 'strong'
                  ? 'text-emerald-300'
                  : musclePreservation.status === 'watch'
                    ? 'text-amber-300'
                    : 'text-rose-300'
              }`}
            >
              {musclePreservation.score}
              <span className="text-xs font-bold text-zinc-500">/100</span>
            </p>
            <span
              className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase ${
                musclePreservation.status === 'strong'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : musclePreservation.status === 'watch'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {musclePreservation.status === 'strong'
                ? 'Strong'
                : musclePreservation.status === 'watch'
                  ? 'Watch'
                  : 'At risk'}
            </span>
          </div>
        </div>

        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              musclePreservation.status === 'strong'
                ? 'bg-emerald-500'
                : musclePreservation.status === 'watch'
                  ? 'bg-amber-400'
                  : 'bg-rose-500'
            }`}
            style={{ width: `${musclePreservation.score}%` }}
          />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Protein avg
            </p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums text-emerald-300">
              {musclePreservation.avgProtein > 0 ? `${musclePreservation.avgProtein}g` : '—'}
              <span className="text-[10px] font-semibold text-zinc-500">
                {' '}
                / {musclePreservation.proteinTarget}g
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Hard sets (7d)
            </p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums text-white">
              {musclePreservation.weeklyHardSets}
              <span className="text-[10px] font-semibold text-zinc-500"> target 10+</span>
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Weight rate
            </p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums text-white">
              {musclePreservation.weightRateLbPerWeek !== null
                ? `${musclePreservation.weightRateLbPerWeek > 0 ? '+' : ''}${musclePreservation.weightRateLbPerWeek} lb/wk`
                : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Last lift
            </p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums text-white">
              {musclePreservation.daysSinceLastLift === null
                ? '—'
                : musclePreservation.daysSinceLastLift === 0
                  ? 'Today'
                  : `${musclePreservation.daysSinceLastLift}d ago`}
            </p>
          </div>
        </div>

        {musclePreservation.muscleGroups.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {musclePreservation.muscleGroups.map((g) => (
              <span
                key={g.group}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  g.status === 'ok'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : g.status === 'low'
                      ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                }`}
              >
                {g.group} · {g.weeklySets} set{g.weeklySets === 1 ? '' : 's'}
              </span>
            ))}
          </div>
        )}

        <ul className="mt-3 space-y-1.5">
          {musclePreservation.tips.map((tip) => (
            <li key={tip} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-zinc-300">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
              <span>{tip}</span>
            </li>
          ))}
        </ul>
      </section>
      </SortableItem>

      {/* GLP-1 / Medication Tracker */}
      {showMedicationTracking && onLogMedication && onDeleteMedication && (
        <SortableItem id="medication">
        <MedicationTracker
          entries={medicationLog}
          medicationName={medicationName}
          cadenceDays={medicationCadenceDays}
          todayIso={todayIsoResolved}
          hapticsEnabled={hapticsEnabled}
          onLogMedication={onLogMedication}
          onDeleteMedication={onDeleteMedication}
        />
        </SortableItem>
      )}

      {/* Body-Weight & 7-Day Moving Average Trend Chart */}
      {weightTrend && (
        <SortableItem id="weight-trend">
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
        </SortableItem>
      )}

      {/* Overall Tracker KPIs from Dashboard & PRs */}
      {stats && (
        <SortableItem id="kpis">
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
        </SortableItem>
      )}

      {/* Weekly Lifting Breakdown */}
      {recentWeeks.length > 0 && (
        <SortableItem id="weekly-training">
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
        </SortableItem>
      )}

      {/* Per-Exercise Progress Chart */}
      {progressExercises.length > 0 && progressChart && (
        <SortableItem id="exercise-progress">
        <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/95 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <BarChart3 className="h-4 w-4 text-sky-400" />
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-200">
                  Exercise Progress
                </h3>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                Estimated 1RM trend across {progressHistory.length} logged session
                {progressHistory.length === 1 ? '' : 's'}
              </p>
            </div>
            <select
              value={activeProgressExercise}
              onChange={(e) => setProgressExercise(e.target.value)}
              aria-label="Select exercise for progress chart"
              className="max-w-[170px] rounded-xl border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-[11px] font-bold text-zinc-200 focus:border-sky-500 focus:outline-none"
            >
              {progressExercises.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-bold tabular-nums">
            <span className="text-zinc-300">
              Latest e1RM <strong className="text-white">{Math.round(progressChart.last.est1Rm)} lb</strong>
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                progressChart.delta >= 0
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {progressChart.delta >= 0 ? '+' : ''}
              {progressChart.delta} lb
            </span>
            <span className="text-zinc-500">
              Best top set {progressChart.last.topWeight} lb × {progressChart.last.topReps}
            </span>
          </div>

          <div className="mt-2 rounded-xl border border-zinc-800/80 bg-zinc-950/90 p-2.5">
            <svg
              viewBox={`0 0 ${progressChart.width} ${progressChart.height}`}
              className="h-28 w-full overflow-visible"
            >
              <line
                x1="10"
                y1="14"
                x2={progressChart.width - 10}
                y2="14"
                stroke="#27272a"
                strokeDasharray="3 3"
              />
              <line
                x1="10"
                y1={progressChart.height - 20}
                x2={progressChart.width - 10}
                y2={progressChart.height - 20}
                stroke="#27272a"
                strokeDasharray="3 3"
              />
              <path
                d={progressChart.path}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {progressChart.coords.map((pt) => (
                <circle
                  key={`${pt.date}-${pt.x}`}
                  cx={pt.x}
                  cy={pt.y}
                  r="3.2"
                  fill="#0ea5e9"
                  stroke="#082f49"
                  strokeWidth="1.2"
                >
                  <title>
                    {pt.date}: e1RM {Math.round(pt.est1Rm)} lb ({pt.sets}×{pt.topReps} @{' '}
                    {pt.topWeight} lb)
                  </title>
                </circle>
              ))}
              <text x="10" y={progressChart.height - 5} fontSize="8" fill="#71717a">
                {progressChart.first.date}
              </text>
              <text
                x={progressChart.width - 10}
                y={progressChart.height - 5}
                fontSize="8"
                fill="#71717a"
                textAnchor="end"
              >
                {progressChart.last.date}
              </text>
            </svg>
          </div>
        </section>
        </SortableItem>
      )}

      {/* Personal Records */}
      {stats && stats.prs.length > 0 && (
        <SortableItem id="prs">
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
        </SortableItem>
      )}
    </SortableGroup>
  );
};
