import type {
  CompletedSetRecord,
  LogSetPayload,
  PersonalRecordRow,
  QueueItem,
  SessionLogEntry,
  WeightUnit,
} from '../types.ts';
import { getTodayISO, round1 } from './date.ts';

export const LB_PER_KG = 2.20462262;

export function kgToLb(kg: number): number {
  return round1(Math.max(0, kg) * LB_PER_KG);
}

export function lbToKg(lb: number): number {
  return round1(Math.max(0, lb) / LB_PER_KG);
}

export function normalizeExerciseKey(name: string): string {
  return name.trim().toLowerCase();
}

export function parsePrWeight(raw: string | number | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }
  if (!raw) return 0;
  const cleaned = String(raw).replace(/[^0-9.]/g, '');
  if (!cleaned) return 0;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function parseSetsReps(raw: string | undefined): { sets: number; reps: number } | null {
  if (!raw) return null;
  const m = raw.match(/(\d+)\s*[×xX*]\s*(\d+)/);
  if (!m) return null;
  const sets = Number(m[1]);
  const reps = Number(m[2]);
  if (sets > 0 && reps > 0) return { sets, reps };
  return null;
}

/**
 * Epley 1-Rep Max estimation (capped at 15 reps to prevent high-rep endurance distortion).
 */
export function estimateOneRepMax(weightLb: number, reps: number): number {
  if (!Number.isFinite(weightLb) || weightLb <= 0 || !Number.isFinite(reps) || reps <= 0) {
    return 0;
  }
  if (reps === 1) return round1(weightLb);
  const effectiveReps = Math.min(15, reps);
  return round1(weightLb * (1 + effectiveReps / 30));
}

export interface ExercisePrRecord {
  bestWeight: number;
  best1Rm: number;
  bestRepsByWeight: Map<number, number>;
}

export function buildBestWeightByExercise(
  sessionLog: SessionLogEntry[],
  prs?: PersonalRecordRow[]
): Map<string, number> {
  const map = new Map<string, number>();

  if (Array.isArray(prs)) {
    for (const pr of prs) {
      const key = normalizeExerciseKey(pr.exercise || '');
      if (!key) continue;
      const wt = parsePrWeight(pr.bestWeight);
      if (wt > (map.get(key) ?? 0)) {
        map.set(key, wt);
      }
    }
  }

  for (const entry of sessionLog) {
    const key = normalizeExerciseKey(entry.payload.exercise || '');
    if (!key) continue;
    const wt = entry.payload.weight;
    if (Number.isFinite(wt) && wt > (map.get(key) ?? 0)) {
      map.set(key, wt);
    }
  }

  return map;
}

export function buildExercisePrRecords(
  sessionLog: SessionLogEntry[],
  prs?: PersonalRecordRow[]
): Map<string, ExercisePrRecord> {
  const map = new Map<string, ExercisePrRecord>();

  const ensure = (key: string): ExercisePrRecord => {
    let rec = map.get(key);
    if (!rec) {
      rec = { bestWeight: 0, best1Rm: 0, bestRepsByWeight: new Map() };
      map.set(key, rec);
    }
    return rec;
  };

  if (Array.isArray(prs)) {
    for (const pr of prs) {
      const key = normalizeExerciseKey(pr.exercise || '');
      if (!key) continue;
      const wt = parsePrWeight(pr.bestWeight);
      if (wt <= 0) continue;
      const rec = ensure(key);
      if (wt > rec.bestWeight) rec.bestWeight = wt;
      const sr = parseSetsReps(pr.setsReps);
      const reps = sr?.reps ?? 1;
      const est = estimateOneRepMax(wt, reps);
      if (est > rec.best1Rm) rec.best1Rm = est;
      const roundedWt = round1(wt);
      if (reps > (rec.bestRepsByWeight.get(roundedWt) ?? 0)) {
        rec.bestRepsByWeight.set(roundedWt, reps);
      }
    }
  }

  for (const entry of sessionLog) {
    const key = normalizeExerciseKey(entry.payload.exercise || '');
    if (!key) continue;
    const wt = entry.payload.weight;
    const reps = entry.payload.reps;
    if (!Number.isFinite(wt) || wt <= 0) continue;
    const rec = ensure(key);
    if (wt > rec.bestWeight) rec.bestWeight = wt;
    const est = estimateOneRepMax(wt, reps);
    if (est > rec.best1Rm) rec.best1Rm = est;
    const roundedWt = round1(wt);
    if (reps > (rec.bestRepsByWeight.get(roundedWt) ?? 0)) {
      rec.bestRepsByWeight.set(roundedWt, reps);
    }
  }

  return map;
}

export interface PrEvaluation {
  isWeightPr: boolean;
  is1RmPr: boolean;
  isRepPr: boolean;
  weightDelta: number;
  oneRmDelta: number;
  repDelta: number;
  est1Rm: number;
}

export function evaluateExercisePr(
  record: ExercisePrRecord | undefined,
  weightLb: number,
  reps: number
): PrEvaluation {
  const est1Rm = estimateOneRepMax(weightLb, reps);
  if (!record || record.bestWeight <= 0 || weightLb <= 0 || reps <= 0) {
    return {
      isWeightPr: false,
      is1RmPr: false,
      isRepPr: false,
      weightDelta: 0,
      oneRmDelta: 0,
      repDelta: 0,
      est1Rm,
    };
  }

  const isWeightPr = weightLb > record.bestWeight + 0.05;
  const is1RmPr = record.best1Rm > 0 && est1Rm > record.best1Rm + 0.5;
  const prevRepsAtWt = record.bestRepsByWeight.get(round1(weightLb)) ?? 0;
  const isRepPr = !isWeightPr && prevRepsAtWt > 0 && reps > prevRepsAtWt;

  return {
    isWeightPr,
    is1RmPr,
    isRepPr,
    weightDelta: isWeightPr ? round1(weightLb - record.bestWeight) : 0,
    oneRmDelta: is1RmPr ? round1(est1Rm - record.best1Rm) : 0,
    repDelta: isRepPr ? reps - prevRepsAtWt : 0,
    est1Rm,
  };
}

export function formatWeightDelta(delta: number): string {
  const rounded = round1(delta);
  const sign = rounded >= 0 ? '+' : '';
  return `${sign}${rounded} lb`;
}

export interface PlateCount {
  plate: number;
  count: number;
}

export interface PlateLoadout {
  unit: WeightUnit;
  barWeight: number;
  targetWeight: number;
  achievedWeight: number;
  perSideWeight: number;
  platesPerSide: PlateCount[];
  remainderTotal: number;
  nextLowerLoadable: number;
  nextHigherLoadable: number;
}

const LB_PLATES = [45, 35, 25, 10, 5, 2.5] as const;
const KG_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25] as const;

export function calculatePlatesPerSide(
  targetWeight: number,
  barWeight: number,
  unit: WeightUnit = 'lb'
): PlateLoadout {
  const safeBar = Number.isFinite(barWeight) ? Math.max(0, barWeight) : 0;
  const safeTarget = Number.isFinite(targetWeight) ? Math.max(safeBar, targetWeight) : safeBar;
  const denom = unit === 'kg' ? KG_PLATES : LB_PLATES;
  const minIncrement = (denom[denom.length - 1] ?? 2.5) * 2;

  let remainingPerSide = (safeTarget - safeBar) / 2;
  const platesPerSide: PlateCount[] = [];

  for (const p of denom) {
    const count = Math.floor((remainingPerSide + 1e-6) / p);
    if (count > 0) {
      platesPerSide.push({ plate: p, count });
      remainingPerSide = Math.max(0, remainingPerSide - count * p);
    }
  }

  const loadedPerSide = platesPerSide.reduce((sum, x) => sum + x.plate * x.count, 0);
  const achievedWeight = round1(safeBar + loadedPerSide * 2);
  const remainderTotal = round1(safeTarget - achievedWeight);
  const stepsFromBar = Math.floor((safeTarget - safeBar + 1e-6) / minIncrement);
  const lower = round1(safeBar + stepsFromBar * minIncrement);
  const higher =
    Math.abs(safeTarget - lower) < 0.01 ? lower : round1(lower + minIncrement);

  return {
    unit,
    barWeight: safeBar,
    targetWeight: round1(safeTarget),
    achievedWeight,
    perSideWeight: round1(loadedPerSide),
    platesPerSide,
    remainderTotal,
    nextLowerLoadable: lower,
    nextHigherLoadable: higher,
  };
}

export interface LatestExerciseTarget {
  date: string;
  loggedAt: string;
  muscleGroup: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
}

/**
 * Summarizes the most recent workout day per exercise, summing working sets across split
 * pyramid/drop-set rows on that same date while selecting the top working weight's reps.
 */
export function buildLatestExerciseTargets(
  sessionLog: SessionLogEntry[]
): Map<string, LatestExerciseTarget> {
  const newestDateByEx = new Map<string, string>();
  for (const entry of sessionLog) {
    const key = normalizeExerciseKey(entry.payload.exercise || '');
    if (!key) continue;
    const prevDate = newestDateByEx.get(key);
    if (!prevDate || entry.payload.date > prevDate) {
      newestDateByEx.set(key, entry.payload.date);
    }
  }

  const result = new Map<string, LatestExerciseTarget>();
  for (const entry of sessionLog) {
    const key = normalizeExerciseKey(entry.payload.exercise || '');
    if (!key) continue;
    const targetDate = newestDateByEx.get(key);
    if (entry.payload.date !== targetDate) continue;

    const existing = result.get(key);
    const setsCount = Math.max(1, Math.round(entry.payload.sets || 1));
    if (!existing) {
      result.set(key, {
        date: entry.payload.date,
        loggedAt: entry.loggedAt,
        muscleGroup: entry.payload.muscleGroup,
        exercise: entry.payload.exercise,
        sets: setsCount,
        reps: entry.payload.reps,
        weight: entry.payload.weight,
      });
    } else {
      existing.sets += setsCount;
      if (
        entry.payload.weight > existing.weight ||
        (entry.payload.weight === existing.weight && entry.loggedAt > existing.loggedAt)
      ) {
        existing.weight = entry.payload.weight;
        existing.reps = entry.payload.reps;
        existing.muscleGroup = entry.payload.muscleGroup || existing.muscleGroup;
      }
      if (entry.loggedAt > existing.loggedAt) {
        existing.loggedAt = entry.loggedAt;
      }
    }
  }

  return result;
}

export interface ExerciseHistorySession {
  date: string;
  sets: number;
  topWeight: number;
  topReps: number;
  volume: number;
  est1Rm: number;
  rir: string;
}

/**
 * Returns up to `limit` most recent workout dates for a specific exercise (newest first),
 * aggregating multiple split rows logged on the same date.
 */
export function getExerciseHistorySessions(
  sessionLog: SessionLogEntry[],
  exerciseName: string,
  limit = 5
): ExerciseHistorySession[] {
  const key = normalizeExerciseKey(exerciseName);
  if (!key) return [];

  const byDate = new Map<string, ExerciseHistorySession>();
  for (const entry of sessionLog) {
    if (normalizeExerciseKey(entry.payload.exercise || '') !== key) continue;
    const d = entry.payload.date;
    const sets = Math.max(1, Math.round(entry.payload.sets || 1));
    const reps = Math.max(1, Math.round(entry.payload.reps || 1));
    const wt = Math.max(0, entry.payload.weight || 0);
    const vol = Math.round(sets * reps * wt);
    const e1rm = estimateOneRepMax(wt, reps);
    const cur = byDate.get(d);
    if (!cur) {
      byDate.set(d, {
        date: d,
        sets,
        topWeight: wt,
        topReps: reps,
        volume: vol,
        est1Rm: e1rm,
        rir: entry.payload.rir || '',
      });
    } else {
      cur.sets += sets;
      cur.volume += vol;
      if (e1rm > cur.est1Rm) cur.est1Rm = e1rm;
      if (wt > cur.topWeight || (wt === cur.topWeight && reps > cur.topReps)) {
        cur.topWeight = wt;
        cur.topReps = reps;
      }
      if (!cur.rir && entry.payload.rir) cur.rir = entry.payload.rir;
    }
  }

  return Array.from(byDate.values())
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit);
}

export interface OverloadSuggestion {
  label: string;
  suggestedWeightLb?: number;
  suggestedReps?: number;
}

/**
 * Generates a progressive overload nudge if the lifter met or beat the queued target last session.
 */
export function computeProgressiveOverloadNudge(
  item: Pick<QueueItem, 'sets' | 'reps' | 'weight'>,
  recentSessions: ExerciseHistorySession[]
): OverloadSuggestion | null {
  const last = recentSessions[0];
  if (!last || last.topWeight <= 0) return null;

  const hitTargetVolume =
    last.sets >= item.sets && last.topWeight >= item.weight && last.topReps >= item.reps;
  if (!hitTargetVolume) return null;

  const rirNum = Number.parseFloat(last.rir);
  const easyEffort = Number.isFinite(rirNum) && rirNum >= 2;
  const increment = last.topWeight >= 135 ? 5 : 2.5;
  const nextWeight = round1(last.topWeight + increment);

  if (easyEffort || last.topReps >= item.reps + 1 || last.topWeight > item.weight) {
    return {
      label: `Hit ${last.sets}×${last.topReps} @ ${last.topWeight} lb last time — try +${increment} lb`,
      suggestedWeightLb: nextWeight,
    };
  }
  return {
    label: `Beat last session — aim for ${last.topReps + 1} reps`,
    suggestedReps: last.topReps + 1,
  };
}

/**
 * Groups completed working sets by distinct weight so pyramid/drop sets record 100% accurate
 * training volume (e.g. 200x6 + 160x10 logs two exact entries instead of a 200x8 inflation).
 */
export function buildPayloadsFromCompletedSets(params: {
  item: QueueItem;
  allSets: CompletedSetRecord[];
  rir: string;
  notes: string;
  unit: WeightUnit;
  dateOverride?: string;
}): LogSetPayload[] {
  const { item, allSets, rir, notes, unit, dateOverride } = params;
  const workingSets = allSets.filter((s) => !s.isWarmup);
  const warmupSets = allSets.filter((s) => s.isWarmup);
  const effectiveSets = workingSets.length > 0 ? workingSets : allSets;

  const toLb = (val: number) => (unit === 'kg' ? kgToLb(val) : Math.max(0, round1(val)));

  const groups: Array<{ rawWeight: number; weightLb: number; repsList: number[] }> = [];
  for (const s of effectiveSets) {
    const wtLb = toLb(s.weight);
    const prevGroup = groups[groups.length - 1];
    if (prevGroup && Math.abs(prevGroup.weightLb - wtLb) < 0.05) {
      prevGroup.repsList.push(s.reps);
    } else {
      groups.push({ rawWeight: s.weight, weightLb: wtLb, repsList: [s.reps] });
    }
  }

  const warmupNote =
    warmupSets.length > 0
      ? `Warmup: ${warmupSets.map((w) => `${w.weight}${unit}×${w.reps}`).join(', ')}`
      : '';

  const targetDate = dateOverride ?? getTodayISO();

  return groups.map((g, idx) => {
    const count = g.repsList.length;
    const totalReps = g.repsList.reduce((sum, r) => sum + r, 0);
    const avgReps = Math.max(1, Math.round(totalReps / count));
    const repsVaried = g.repsList.some((r) => r !== g.repsList[0]);

    const extraParts: string[] = [];
    if (idx === 0 && notes.trim()) extraParts.push(notes.trim());
    if (unit === 'kg') extraParts.push(`${g.rawWeight} kg`);
    if (repsVaried) extraParts.push(`Reps: ${g.repsList.join('/')}`);
    if (idx === 0 && warmupNote) extraParts.push(warmupNote);

    return {
      queueId: idx === groups.length - 1 ? item.id : '',
      date: targetDate,
      muscleGroup: item.muscleGroup,
      exercise: item.exercise,
      sets: count,
      reps: avgReps,
      weight: g.weightLb,
      rir,
      notes: extraParts.join(' · '),
    };
  });
}
