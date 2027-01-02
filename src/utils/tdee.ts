import type { DailyNutritionStat, FitnessGoal, WeightLogEntry } from '../types.ts';
import { round1, shiftIsoDate, toLocalISO } from './date.ts';

export interface AdaptiveTdeeResult {
  estimatedTdee: number;
  avgDailyCalories: number;
  weeklyWeightChangeLb: number;
  dailyEnergyBalanceKcal: number;
  startAvgWeightLb: number;
  endAvgWeightLb: number;
  loggedCalorieDays: number;
  loggedWeightDays: number;
  incompleteDaysSkipped: number;
  loggedDayCoveragePct: number;
  windowDays: number;
  confidence: 'high' | 'medium' | 'low';
  recommendedCalories: {
    cut: number;
    maintain: number;
    bulk: number;
  };
}

const DAY_MS = 86_400_000;

function isoToUtcMs(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getTime();
}

/** Mean timestamp (ms) of samples so edge-clipped rolling bands yield unbiased day spans. */
function meanSampleTimeMs(samples: Array<{ date: string }>): number {
  if (samples.length === 0) return 0;
  return samples.reduce((sum, s) => sum + isoToUtcMs(s.date), 0) / samples.length;
}

/**
 * Computes a MacroFactor-style Adaptive TDEE from rolling weight trend vs. logged daily calories.
 * Uses 3,500 kcal per lb of body-weight change across a smoothed 14–28 day window.
 *
 * Edge-case handling:
 * - Partial "today" logs are excluded using a dynamic threshold vs. the user's typical intake.
 * - Days under 400 kcal are treated as incomplete and skipped.
 * - Weight bands are centered on their actual sample dates so clipped start/end windows
 *   do not distort the implied weekly rate.
 * - Returns null if fewer than 5 complete calorie days or low day coverage.
 */
export function calculateAdaptiveTdee(params: {
  dailyNutrition: DailyNutritionStat[];
  weightLog: WeightLogEntry[];
  windowDays?: number;
  todayIso?: string;
}): AdaptiveTdeeResult | null {
  const windowDays = Math.max(14, Math.min(28, params.windowDays ?? 14));
  const todayIso = params.todayIso ?? toLocalISO(new Date());
  const startIso = shiftIsoDate(todayIso, -(windowDays - 1));
  const lookbackIso = shiftIsoDate(startIso, -7);

  // Deduplicate & validate weights in [lookbackIso, todayIso]
  const wtByDate = new Map<string, number>();
  for (const w of params.weightLog) {
    if (w.date >= lookbackIso && w.date <= todayIso && w.weight > 60 && w.weight < 500) {
      wtByDate.set(w.date, w.weight);
    }
  }
  const sortedWeights = Array.from(wtByDate.entries())
    .map(([date, weight]) => ({ date, weight }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const windowWeights = sortedWeights.filter((w) => w.date >= startIso);
  if (windowWeights.length < 4) return null;

  const firstPt = windowWeights[0];
  const lastPt = windowWeights[windowWeights.length - 1];

  const rawDaySpan = (isoToUtcMs(lastPt.date) - isoToUtcMs(firstPt.date)) / DAY_MS;
  if (rawDaySpan < 6) return null;

  // Smoothed bands at the start/end of the available span to suppress water-weight noise.
  // A 7-day lookback allows the first band to use days just before the window edge.
  const startSamples = sortedWeights.filter(
    (w) => w.date >= shiftIsoDate(firstPt.date, -3) && w.date <= shiftIsoDate(firstPt.date, 4)
  );
  const endSamples = sortedWeights.filter(
    (w) => w.date >= shiftIsoDate(lastPt.date, -4) && w.date <= lastPt.date
  );
  if (startSamples.length === 0 || endSamples.length === 0) return null;

  const startAvg = startSamples.reduce((s, x) => s + x.weight, 0) / startSamples.length;
  const endAvg = endSamples.reduce((s, x) => s + x.weight, 0) / endSamples.length;

  // Use band centers for the elapsed time so asymmetrically clipped bands stay unbiased.
  const bandDaySpan = (meanSampleTimeMs(endSamples) - meanSampleTimeMs(startSamples)) / DAY_MS;
  if (bandDaySpan < 5) return null;

  // ---- Calorie completeness logic ----
  const daysInSpan = Array.from({ length: Math.floor(rawDaySpan) + 1 }, (_, i) =>
    shiftIsoDate(firstPt.date, i)
  );
  const nutByDate = new Map<string, DailyNutritionStat>();
  for (const d of params.dailyNutrition) {
    if (d.date >= firstPt.date && d.date <= lastPt.date) nutByDate.set(d.date, d);
  }

  // Baseline typical intake from non-today days (used to detect partial today logs)
  const priorCalValues = daysInSpan
    .filter((date) => date !== todayIso)
    .map((date) => nutByDate.get(date)?.calories ?? 0)
    .filter((cal) => cal >= 400);
  const typicalIntake =
    priorCalValues.length > 0
      ? priorCalValues.reduce((s, c) => s + c, 0) / priorCalValues.length
      : 0;
  const todayPartialThreshold = Math.max(800, Math.round(typicalIntake * 0.6));

  let incompleteDaysSkipped = 0;
  const validCalDays: DailyNutritionStat[] = [];
  for (const date of daysInSpan) {
    const day = nutByDate.get(date);
    if (!day || day.calories < 400) {
      incompleteDaysSkipped += 1;
      continue;
    }
    // Exclude a partial "today" unless it already looks like a complete day of eating
    if (date === todayIso && day.calories < todayPartialThreshold) {
      incompleteDaysSkipped += 1;
      continue;
    }
    validCalDays.push(day);
  }

  if (validCalDays.length < 5) return null;

  const coverage = Math.min(1, validCalDays.length / Math.max(1, daysInSpan.length));
  if (coverage < 0.4) return null;

  const avgDailyCalories = Math.round(
    validCalDays.reduce((s, d) => s + d.calories, 0) / validCalDays.length
  );

  const totalDeltaLb = endAvg - startAvg;
  const weeklyWeightChangeLb = round1((totalDeltaLb / bandDaySpan) * 7);
  // Daily surplus/deficit implied by weight change (3500 kcal/lb)
  const rawDailyBalance = Math.round((totalDeltaLb * 3500) / bandDaySpan);
  // Clamp extreme water-weight swings to keep TDEE estimate sane
  const dailyEnergyBalanceKcal = Math.max(-1500, Math.min(1500, rawDailyBalance));
  const rawTdee = avgDailyCalories - dailyEnergyBalanceKcal;
  const estimatedTdee = Math.max(1100, Math.min(5500, Math.round(rawTdee / 10) * 10));

  // Confidence is based on the full observed span (not band centers, which shrink inward
  // when weigh-ins are dense), plus day coverage and sample counts.
  const confidence: 'high' | 'medium' | 'low' =
    rawDaySpan >= 11 &&
    bandDaySpan >= 6 &&
    validCalDays.length >= 10 &&
    windowWeights.length >= 8 &&
    coverage >= 0.75
      ? 'high'
      : rawDaySpan >= 8 &&
          bandDaySpan >= 5 &&
          validCalDays.length >= 7 &&
          windowWeights.length >= 5 &&
          coverage >= 0.55
        ? 'medium'
        : 'low';

  return {
    estimatedTdee,
    avgDailyCalories,
    weeklyWeightChangeLb,
    dailyEnergyBalanceKcal,
    startAvgWeightLb: round1(startAvg),
    endAvgWeightLb: round1(endAvg),
    loggedCalorieDays: validCalDays.length,
    loggedWeightDays: windowWeights.length,
    incompleteDaysSkipped,
    loggedDayCoveragePct: Math.round(coverage * 100),
    windowDays: Math.round(rawDaySpan),
    confidence,
    recommendedCalories: {
      cut: Math.max(1200, Math.round((estimatedTdee - 450) / 10) * 10),
      maintain: estimatedTdee,
      bulk: Math.round((estimatedTdee + 250) / 10) * 10,
    },
  };
}

export interface WeeklyCheckIn {
  weekStart: string;
  weekEnd: string;
  loggedNutritionDays: number;
  avgCalories: number;
  avgProtein: number;
  proteinTarget: number;
  proteinHitDays: number;
  weightEntries: number;
  daysSinceWeighIn: number | null;
  weeklyWeightChangeLb: number | null;
  tdee: AdaptiveTdeeResult | null;
  goal: FitnessGoal;
  goalRateLbPerWeek: number;
  calorieAdjustment: number;
  suggestedCalorieTarget: number;
  suggestedProteinTarget: number;
  status: 'on_track' | 'losing_fast' | 'gaining_fast' | 'stalled' | 'low_data';
  headline: string;
  detail: string;
}

const GOAL_RATE_LB_PER_WEEK: Record<FitnessGoal, number> = {
  cut: -0.75,
  maintain: 0,
  bulk: 0.3,
};

/**
 * MacroFactor-style weekly check-in: reviews the last 7 days of intake, protein adherence,
 * weigh-in consistency and weight trend, then proposes a cautious calorie adjustment.
 */
export function buildWeeklyCheckIn(params: {
  dailyNutrition: DailyNutritionStat[];
  weightLog: WeightLogEntry[];
  proteinTarget: number;
  calorieTarget: number;
  goal?: FitnessGoal;
  todayIso?: string;
}): WeeklyCheckIn {
  const todayIso = params.todayIso ?? toLocalISO(new Date());
  const goal: FitnessGoal = params.goal ?? 'maintain';
  const goalRate = GOAL_RATE_LB_PER_WEEK[goal];
  const weekStart = shiftIsoDate(todayIso, -6);
  const weekEnd = todayIso;

  const nutByDate = new Map<string, DailyNutritionStat>();
  for (const d of params.dailyNutrition) {
    if (d.date >= weekStart && d.date <= weekEnd) nutByDate.set(d.date, d);
  }

  const weekDays = Array.from({ length: 7 }, (_, i) => shiftIsoDate(weekStart, i));
  const priorValidCals = params.dailyNutrition
    .filter((d) => d.date < todayIso && d.date >= shiftIsoDate(todayIso, -13) && d.calories >= 400)
    .map((d) => d.calories);
  const typical =
    priorValidCals.length > 0
      ? priorValidCals.reduce((s, c) => s + c, 0) / priorValidCals.length
      : 0;
  const todayThreshold = Math.max(800, Math.round(typical * 0.6));

  const loggedDays: DailyNutritionStat[] = [];
  for (const date of weekDays) {
    const day = nutByDate.get(date);
    if (!day || day.calories < 400) continue;
    if (date === todayIso && day.calories < todayThreshold) continue;
    loggedDays.push(day);
  }

  const loggedNutritionDays = loggedDays.length;
  const avgCalories =
    loggedNutritionDays > 0
      ? Math.round(loggedDays.reduce((s, d) => s + d.calories, 0) / loggedNutritionDays)
      : 0;
  const avgProtein =
    loggedNutritionDays > 0
      ? Math.round(loggedDays.reduce((s, d) => s + d.protein, 0) / loggedNutritionDays)
      : 0;
  const proteinHitDays = loggedDays.filter((d) => d.protein >= params.proteinTarget).length;

  // Weigh-ins in the last 7 days
  const weighDates = new Set(
    params.weightLog
      .filter((w) => w.date >= weekStart && w.date <= todayIso && w.weight > 60 && w.weight < 500)
      .map((w) => w.date)
  );
  const weightEntries = weighDates.size;
  const latestWeighDate = Array.from(weighDates).sort().pop();
  const daysSinceWeighIn = latestWeighDate
    ? Math.round((isoToUtcMs(todayIso) - isoToUtcMs(latestWeighDate)) / DAY_MS)
    : null;

  const tdee = calculateAdaptiveTdee({
    dailyNutrition: params.dailyNutrition,
    weightLog: params.weightLog,
    windowDays: 14,
    todayIso,
  });

  // Prefer the adaptive 14-day trend when available; otherwise compute the 7-day weight delta.
  let weeklyWeightChangeLb: number | null = null;
  if (tdee) {
    weeklyWeightChangeLb = tdee.weeklyWeightChangeLb;
  } else {
    const byDate = new Map<string, WeightLogEntry>();
    for (const w of params.weightLog) {
      if (w.date <= todayIso && w.weight > 60 && w.weight < 500) {
        byDate.set(w.date, w);
      }
    }
    const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const recent = sorted.filter((w) => w.date >= shiftIsoDate(todayIso, -13));
    if (recent.length >= 2) {
      const bandSize = Math.min(3, Math.floor(recent.length / 2));
      const firstBand = recent.slice(0, bandSize);
      const lastBand = recent.slice(-bandSize);
      const firstAvg = firstBand.reduce((s, w) => s + w.weight, 0) / firstBand.length;
      const lastAvg = lastBand.reduce((s, w) => s + w.weight, 0) / lastBand.length;
      const spanDays = Math.max(
        1,
        (meanSampleTimeMs(lastBand) - meanSampleTimeMs(firstBand)) / DAY_MS
      );
      weeklyWeightChangeLb = round1(((lastAvg - firstAvg) / spanDays) * 7);
    }
  }

  const latestWeight = params.weightLog
    .filter((w) => w.date <= todayIso && w.weight > 60 && w.weight < 500)
    .sort((a, b) => b.date.localeCompare(a.date))[0]?.weight;

  const suggestedProteinTarget = latestWeight
    ? Math.max(
        params.proteinTarget,
        Math.round((latestWeight * (goal === 'cut' ? 0.9 : 0.82)) / 5) * 5
      )
    : params.proteinTarget;

  let status: WeeklyCheckIn['status'] = 'on_track';
  let adjustment = 0;
  let headline = 'On track — keep doing what works';
  let detail: string;

  if (loggedNutritionDays < 4 || weeklyWeightChangeLb === null) {
    status = 'low_data';
    headline = 'Keep logging to unlock your check-in';
    detail = `Log meals on at least 4 days and weigh in at least twice weekly. You have ${loggedNutritionDays}/7 nutrition days and ${weightEntries} weigh-in${weightEntries === 1 ? '' : 's'} this week.`;
  } else {
    const rate = weeklyWeightChangeLb;
    const target = goalRate;
    const errorLbPerWk = rate - target; // positive = losing slower / gaining faster than desired

    if (goal === 'cut') {
      if (rate > -0.15) {
        status = 'stalled';
        headline = 'Progress has stalled — trim intake slightly';
        adjustment = -Math.min(200, Math.max(100, Math.round((Math.abs(errorLbPerWk) * 500 * 0.45) / 25) * 25));
        detail = `Your trend is ${rate > 0 ? '+' : ''}${rate} lb/wk vs. a target of ${target} lb/wk. A small deficit bump should restart fat loss without hurting training.`;
      } else if (rate < -1.4) {
        status = 'losing_fast';
        headline = 'Losing faster than planned — protect muscle';
        adjustment = Math.min(200, Math.max(100, Math.round(((target - rate) * 500 * 0.45) / 25) * 25));
        detail = `At ${rate} lb/wk you are dropping quickly. Add calories back to reduce muscle-loss risk.`;
      } else {
        detail = `Your trend is ${rate} lb/wk vs. a target of ${target} lb/wk — right in the muscle-sparing zone.`;
      }
    } else if (goal === 'bulk') {
      if (rate > 0.85) {
        status = 'gaining_fast';
        headline = 'Gaining faster than planned — ease off the surplus';
        adjustment = -Math.min(200, Math.max(100, Math.round(((rate - target) * 500 * 0.45) / 25) * 25));
        detail = `At +${rate} lb/wk you are likely adding more fat than needed. Target +${target} lb/wk for a leaner gain.`;
      } else if (rate < 0.05) {
        status = 'stalled';
        headline = 'Weight is flat — add a small surplus';
        adjustment = Math.min(200, Math.max(100, Math.round(((target - rate) * 500 * 0.45) / 25) * 25));
        detail = `Your trend is ${rate > 0 ? '+' : ''}${rate} lb/wk vs. a target of +${target} lb/wk. Add a few calories to support growth.`;
      } else {
        detail = `Your trend is +${rate} lb/wk vs. a target of +${target} lb/wk — a controlled lean gain.`;
      }
    } else {
      if (Math.abs(rate) > 0.5) {
        status = rate > 0 ? 'gaining_fast' : 'losing_fast';
        headline = rate > 0 ? 'Drifting upward — trim slightly to maintain' : 'Drifting downward — add slightly to maintain';
        const mag = Math.min(200, Math.max(100, Math.round((Math.abs(rate) * 500 * 0.45) / 25) * 25));
        adjustment = rate > 0 ? -mag : mag;
        detail = `Your trend is ${rate > 0 ? '+' : ''}${rate} lb/wk. Small adjustments keep maintenance steady.`;
      } else {
        detail = `Your trend is ${rate > 0 ? '+' : ''}${rate} lb/wk — stable maintenance.`;
      }
    }

    adjustment = Math.max(-250, Math.min(250, Math.round(adjustment / 25) * 25));
    if (Math.abs(adjustment) < 50) adjustment = 0;
  }

  // Protein reminder takes priority when adherence is low
  if (loggedNutritionDays >= 4 && proteinHitDays <= Math.floor(loggedNutritionDays / 2) && status !== 'low_data') {
    detail += ` Protein averaged ${avgProtein}g vs. ${params.proteinTarget}g target (${proteinHitDays}/${loggedNutritionDays} days hit).`;
  }

  const suggestedCalorieTarget = Math.max(1100, params.calorieTarget + adjustment);

  return {
    weekStart,
    weekEnd,
    loggedNutritionDays,
    avgCalories,
    avgProtein,
    proteinTarget: params.proteinTarget,
    proteinHitDays,
    weightEntries,
    daysSinceWeighIn,
    weeklyWeightChangeLb,
    tdee,
    goal,
    goalRateLbPerWeek: goalRate,
    calorieAdjustment: adjustment,
    suggestedCalorieTarget,
    suggestedProteinTarget,
    status,
    headline,
    detail,
  };
}

/**
 * Computes starter daily calorie & protein targets for onboarding based on body weight and goal.
 */
export function computeStarterTargets(
  bodyWeightLb: number,
  goal: FitnessGoal
): { calorieTarget: number; proteinTarget: number } {
  const safeWt = Math.max(85, Math.min(400, Number(bodyWeightLb) || 180));
  const estMaintenance = safeWt * 14.5;
  const rawCal =
    goal === 'cut'
      ? estMaintenance - 450
      : goal === 'bulk'
        ? estMaintenance + 250
        : estMaintenance;

  const calorieTarget = Math.max(1300, Math.round(rawCal / 50) * 50);
  const proteinPerLb = goal === 'cut' ? 0.9 : 0.82;
  const proteinTarget = Math.max(80, Math.min(280, Math.round((safeWt * proteinPerLb) / 5) * 5));

  return { calorieTarget, proteinTarget };
}
