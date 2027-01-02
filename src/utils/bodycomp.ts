import type {
  DailyNutritionStat,
  MealCategory,
  NutritionLogEntry,
  SessionLogEntry,
  WeightLogEntry,
} from '../types.ts';
import { round1, shiftIsoDate, toLocalISO } from './date.ts';

export const MEAL_PROTEIN_SPLIT: Record<MealCategory, number> = {
  Breakfast: 0.25,
  Lunch: 0.3,
  Dinner: 0.3,
  Snack: 0.15,
};

/** Splits the daily protein target across meals (inspired by protein-distribution research). */
export function getPerMealProteinTargets(proteinTarget: number): Record<MealCategory, number> {
  const safe = Math.max(20, Math.round(proteinTarget || 0));
  const out = {} as Record<MealCategory, number>;
  for (const meal of Object.keys(MEAL_PROTEIN_SPLIT) as MealCategory[]) {
    out[meal] = Math.max(10, Math.round((safe * MEAL_PROTEIN_SPLIT[meal]) / 5) * 5);
  }
  return out;
}

export interface MealProteinChip {
  meal: MealCategory;
  protein: number;
  target: number;
  hit: boolean;
}

export function buildMealProteinChips(
  entries: NutritionLogEntry[],
  dateIso: string,
  proteinTarget: number
): MealProteinChip[] {
  const targets = getPerMealProteinTargets(proteinTarget);
  const totals: Record<MealCategory, number> = {
    Breakfast: 0,
    Lunch: 0,
    Dinner: 0,
    Snack: 0,
  };
  for (const e of entries) {
    if (e.payload.date !== dateIso) continue;
    const meal = (e.payload.meal in totals ? e.payload.meal : 'Snack') as MealCategory;
    totals[meal] = round1(totals[meal] + Math.max(0, e.payload.protein || 0));
  }
  return (['Breakfast', 'Lunch', 'Dinner', 'Snack'] as MealCategory[]).map((meal) => ({
    meal,
    protein: totals[meal],
    target: targets[meal],
    hit: totals[meal] >= targets[meal],
  }));
}

export interface HydrationStatus {
  consumedOz: number;
  targetOz: number;
  remainingOz: number;
  pct: number;
}

export function getHydrationStatus(consumedOz: number, targetOz: number): HydrationStatus {
  const safeTarget = Math.max(16, Math.round(targetOz || 100));
  const consumed = Math.max(0, Math.round(consumedOz || 0));
  return {
    consumedOz: consumed,
    targetOz: safeTarget,
    remainingOz: Math.max(0, safeTarget - consumed),
    pct: Math.min(100, Math.round((consumed / safeTarget) * 100)),
  };
}

export interface MuscleGroupVolume {
  group: string;
  weeklySets: number;
  status: 'ok' | 'low' | 'none';
}

export interface MusclePreservationResult {
  score: number;
  status: 'strong' | 'watch' | 'at_risk';
  weightRateLbPerWeek: number | null;
  avgProtein: number;
  proteinTarget: number;
  proteinHitRatio: number;
  loggedDays: number;
  weeklyHardSets: number;
  daysSinceLastLift: number | null;
  muscleGroups: MuscleGroupVolume[];
  tips: string[];
}

const WEEKLY_SETS_TARGET = 6;

function isoMs(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getTime();
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((isoMs(toIso) - isoMs(fromIso)) / 86_400_000);
}

/**
 * Scores how well current habits protect lean mass (especially relevant on GLP-1s / cuts):
 *  - Protein adherence (35 pts)
 *  - Weight-loss / gain rate safety (30 pts)
 *  - Resistance training volume & recency (35 pts)
 */
export function computeMusclePreservation(params: {
  weightLog: WeightLogEntry[];
  dailyNutrition: DailyNutritionStat[];
  sessionLog: SessionLogEntry[];
  proteinTarget: number;
  calorieTarget: number;
  todayIso?: string;
}): MusclePreservationResult {
  const todayIso = params.todayIso ?? toLocalISO(new Date());
  const start14 = shiftIsoDate(todayIso, -13);
  const weekStart = shiftIsoDate(todayIso, -6);

  // ---- Protein adherence (last 14 days, complete days only) ----
  const nutByDate = new Map<string, DailyNutritionStat>();
  for (const d of params.dailyNutrition) {
    if (d.date >= start14 && d.date <= todayIso) nutByDate.set(d.date, d);
  }
  const days: DailyNutritionStat[] = [];
  for (let i = 13; i >= 0; i--) {
    const date = shiftIsoDate(todayIso, -i);
    const day = nutByDate.get(date);
    if (!day || day.calories < 400) continue;
    if (date === todayIso && day.calories < 800) continue;
    days.push(day);
  }
  const loggedDays = days.length;
  const avgProtein =
    loggedDays > 0 ? Math.round(days.reduce((s, d) => s + d.protein, 0) / loggedDays) : 0;
  const hitDays = days.filter((d) => d.protein >= params.proteinTarget).length;
  const proteinHitRatio = loggedDays > 0 ? hitDays / loggedDays : 0;
  const proteinScore =
    loggedDays === 0
      ? 14
      : Math.min(1, avgProtein / Math.max(1, params.proteinTarget)) * 35;

  // ---- Weight trend safety ----
  const weightsByDate = new Map<string, WeightLogEntry>();
  for (const w of params.weightLog) {
    if (w.date <= todayIso && w.date >= shiftIsoDate(todayIso, -20) && w.weight > 60 && w.weight < 500) {
      weightsByDate.set(w.date, w);
    }
  }
  const weights = Array.from(weightsByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  let weightRateLbPerWeek: number | null = null;
  if (weights.length >= 2) {
    const bandSize = Math.min(3, Math.floor(weights.length / 2));
    const firstBand = weights.slice(0, bandSize);
    const lastBand = weights.slice(-bandSize);
    const firstAvg = firstBand.reduce((s, w) => s + w.weight, 0) / firstBand.length;
    const lastAvg = lastBand.reduce((s, w) => s + w.weight, 0) / lastBand.length;
    const span = Math.max(
      1,
      daysBetween(firstBand[0].date, lastBand[lastBand.length - 1].date)
    );
    weightRateLbPerWeek = round1(((lastAvg - firstAvg) / span) * 7);
  }
  let rateScore = 18;
  if (weightRateLbPerWeek !== null) {
    const r = weightRateLbPerWeek;
    if (r < -1.5) rateScore = 6;
    else if (r < -1.0) rateScore = 18;
    else if (r <= 0.75) rateScore = 30;
    else if (r <= 1.25) rateScore = 20;
    else rateScore = 8;
  }

  // ---- Resistance training stimulus ----
  const liftDates = new Set<string>();
  let weeklyHardSets = 0;
  const groupSets = new Map<string, number>();
  for (const s of params.sessionLog) {
    const date = s.payload.date;
    if (!date || date > todayIso) continue;
    liftDates.add(date);
    if (date >= weekStart) {
      const sets = Math.max(1, Math.round(s.payload.sets || 1));
      weeklyHardSets += sets;
      const grp = (s.payload.muscleGroup || 'Other').trim() || 'Other';
      groupSets.set(grp, (groupSets.get(grp) ?? 0) + sets);
    }
  }
  const sortedLiftDates = Array.from(liftDates).sort();
  const lastLiftDate = sortedLiftDates[sortedLiftDates.length - 1] ?? null;
  const daysSinceLastLift = lastLiftDate ? daysBetween(lastLiftDate, todayIso) : null;

  let trainingScore = 4;
  if (weeklyHardSets >= 10) trainingScore = 30;
  else if (weeklyHardSets >= 6) trainingScore = 23;
  else if (weeklyHardSets >= 3) trainingScore = 15;
  else if (weeklyHardSets >= 1) trainingScore = 9;
  if (daysSinceLastLift !== null && daysSinceLastLift <= 3 && trainingScore < 35) {
    trainingScore += 5;
  }
  trainingScore = Math.min(35, trainingScore);

  const score = Math.max(0, Math.min(100, Math.round(proteinScore + rateScore + trainingScore)));
  const status: MusclePreservationResult['status'] =
    score >= 75 ? 'strong' : score >= 55 ? 'watch' : 'at_risk';

  // Per-muscle-group weekly sets (groups trained in the last 21 days)
  const recentGroups = new Set<string>();
  const threeWeeksAgo = shiftIsoDate(todayIso, -20);
  for (const s of params.sessionLog) {
    if (s.payload.date >= threeWeeksAgo && s.payload.date <= todayIso) {
      const grp = (s.payload.muscleGroup || '').trim();
      if (grp && grp !== 'Other' && grp !== 'Full Body') recentGroups.add(grp);
    }
  }
  const muscleGroups: MuscleGroupVolume[] = Array.from(recentGroups)
    .map((group) => {
      const weeklySets = groupSets.get(group) ?? 0;
      const status: MuscleGroupVolume['status'] =
        weeklySets >= WEEKLY_SETS_TARGET ? 'ok' : weeklySets >= 1 ? 'low' : 'none';
      return { group, weeklySets, status };
    })
    .sort((a, b) => a.weeklySets - b.weeklySets);

  // ---- Actionable tips ----
  const tips: string[] = [];
  if (loggedDays > 0 && avgProtein < params.proteinTarget * 0.9) {
    tips.push(
      `Protein is averaging ${avgProtein}g vs. ${params.proteinTarget}g target — anchor each meal with 30–45g protein to protect lean mass.`
    );
  }
  if (weightRateLbPerWeek !== null && weightRateLbPerWeek < -1.0) {
    tips.push(
      `Losing ${Math.abs(weightRateLbPerWeek)} lb/wk. Aim for 0.5–1.0 lb/wk; add ~150 kcal from protein or ease the deficit to reduce muscle loss.`
    );
  }
  if (weightRateLbPerWeek !== null && weightRateLbPerWeek > 1.25) {
    tips.push('Gaining faster than ~1.25 lb/wk — trim calories slightly to keep the gain leaner.');
  }
  if (weeklyHardSets < 8) {
    tips.push(
      `Only ${weeklyHardSets} hard sets logged in the last 7 days. 10–14+ weekly sets with progressive overload strongly protects muscle.`
    );
  }
  if (daysSinceLastLift !== null && daysSinceLastLift >= 4) {
    tips.push(`It has been ${daysSinceLastLift} days since your last lift — book a session soon.`);
  }
  const lagging = muscleGroups.filter((g) => g.status !== 'ok');
  if (lagging.length > 0 && weeklyHardSets > 0) {
    tips.push(
      `Lagging this week: ${lagging.map((g) => `${g.group} (${g.weeklySets} sets)`).join(', ')}.`
    );
  }
  if (tips.length === 0) {
    tips.push('Protein, training stimulus and weight trend all look muscle-sparing. Keep going!');
  }

  return {
    score,
    status,
    weightRateLbPerWeek,
    avgProtein,
    proteinTarget: params.proteinTarget,
    proteinHitRatio: round1(proteinHitRatio),
    loggedDays,
    weeklyHardSets,
    daysSinceLastLift,
    muscleGroups,
    tips: tips.slice(0, 4),
  };
}
