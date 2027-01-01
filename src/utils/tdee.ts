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
  windowDays: number;
  confidence: 'high' | 'medium' | 'low';
  recommendedCalories: {
    cut: number;
    maintain: number;
    bulk: number;
  };
}

/**
 * Computes a MacroFactor-style Adaptive TDEE from rolling weight trend vs. logged daily calories.
 * Uses 3,500 kcal per lb of body-weight change across a smoothed 14–28 day window.
 * Returns null if there isn't enough logged weight/calorie data yet.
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
  const lookbackIso = shiftIsoDate(startIso, -6);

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

  // Compute smoothed 5-day average at start and end of available span to suppress water-weight noise
  const firstPt = windowWeights[0];
  const lastPt = windowWeights[windowWeights.length - 1];
  const daySpan =
    (new Date(`${lastPt.date}T00:00:00`).getTime() -
      new Date(`${firstPt.date}T00:00:00`).getTime()) /
    86_400_000;

  if (daySpan < 6) return null;

  const startBandEnd = shiftIsoDate(firstPt.date, 4);
  const startBandBegin = shiftIsoDate(firstPt.date, -3);
  const startSamples = sortedWeights.filter(
    (w) => w.date >= startBandBegin && w.date <= startBandEnd
  );

  const endBandBegin = shiftIsoDate(lastPt.date, -4);
  const endSamples = sortedWeights.filter(
    (w) => w.date >= endBandBegin && w.date <= lastPt.date
  );

  const startAvg =
    startSamples.reduce((s, x) => s + x.weight, 0) / Math.max(1, startSamples.length);
  const endAvg =
    endSamples.reduce((s, x) => s + x.weight, 0) / Math.max(1, endSamples.length);

  // Average daily calories on logged days in [firstPt.date, lastPt.date] (exclude partial today if < 400 kcal)
  const validCalDays = params.dailyNutrition.filter((d) => {
    if (d.date < firstPt.date || d.date > lastPt.date) return false;
    if (d.calories < 400) return false;
    if (d.date === todayIso && d.calories < 800) return false;
    return true;
  });

  if (validCalDays.length < 5) return null;

  const avgDailyCalories = Math.round(
    validCalDays.reduce((s, d) => s + d.calories, 0) / validCalDays.length
  );

  const totalDeltaLb = endAvg - startAvg;
  const weeklyWeightChangeLb = round1((totalDeltaLb / daySpan) * 7);
  // Daily surplus/deficit implied by weight change (3500 kcal/lb)
  const rawDailyBalance = Math.round((totalDeltaLb * 3500) / daySpan);
  // Clamp extreme water-weight swings to keep TDEE estimate sane
  const dailyEnergyBalanceKcal = Math.max(-1500, Math.min(1500, rawDailyBalance));
  const rawTdee = avgDailyCalories - dailyEnergyBalanceKcal;
  const estimatedTdee = Math.max(1100, Math.min(5500, Math.round(rawTdee / 10) * 10));

  const confidence: 'high' | 'medium' | 'low' =
    daySpan >= 12 && validCalDays.length >= 10 && windowWeights.length >= 8
      ? 'high'
      : daySpan >= 9 && validCalDays.length >= 7 && windowWeights.length >= 5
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
    windowDays: Math.round(daySpan),
    confidence,
    recommendedCalories: {
      cut: Math.max(1200, Math.round((estimatedTdee - 450) / 10) * 10),
      maintain: estimatedTdee,
      bulk: Math.round((estimatedTdee + 250) / 10) * 10,
    },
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
