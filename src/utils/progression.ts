import type { ExerciseHistorySession, OverloadSuggestion } from './pr.ts';
import { round1 } from './date.ts';

export interface DoubleProgressionInput {
  sets: number;
  reps: number;
  weight: number;
}

export interface DoubleProgressionResult {
  nextWeightLb: number;
  nextReps: number;
  nextSets: number;
  repMin: number;
  repMax: number;
  action: 'increase_weight' | 'add_reps' | 'hold' | 'no_history';
  label: string;
  reason: string;
  overload?: OverloadSuggestion;
}

/**
 * Classic double-progression engine:
 *  1. Work inside a rep range [repMin, repMax] at the same load.
 *  2. Once every target set reaches the top of the range (and RIR isn't 0),
 *     add load and drop reps back to the bottom of the range.
 *  3. If the target was not met, hold weight and repeat / build back up.
 *
 * `recentSessions` is ordered newest-first (see getExerciseHistorySessions).
 */
export function computeDoubleProgression(
  item: DoubleProgressionInput,
  recentSessions: ExerciseHistorySession[],
  options?: { repRangeWidth?: number }
): DoubleProgressionResult {
  const repMin = Math.max(1, Math.round(item.reps || 8));
  const repMax = repMin + Math.max(1, options?.repRangeWidth ?? 2);
  const targetSets = Math.max(1, Math.round(item.sets || 3));
  const queuedWeight = Math.max(0, item.weight || 0);

  const hold = (reason: string, label?: string): DoubleProgressionResult => ({
    nextWeightLb: queuedWeight,
    nextReps: repMin,
    nextSets: targetSets,
    repMin,
    repMax,
    action: recentSessions.length > 0 && recentSessions[0].topWeight > 0 ? 'hold' : 'no_history',
    label: label ?? `Target ${targetSets}×${repMin} @ ${queuedWeight} lb`,
    reason,
  });

  const last = recentSessions[0];
  if (!last || last.topWeight <= 0) {
    return hold('Log this exercise once to start double-progression targets.');
  }

  const lastWeight = last.topWeight;
  const lastReps = Math.max(1, Math.round(last.topReps || 1));
  const lastSets = Math.max(1, Math.round(last.sets || 1));
  const baseWeight = queuedWeight > 0 ? Math.max(queuedWeight, lastWeight) : lastWeight;
  const rirNum = Number.parseFloat(last.rir);
  const rirKnown = Number.isFinite(rirNum);
  const hitSets = lastSets >= targetSets;

  // Top of rep range reached with target sets -> add load, reset reps to range bottom
  if (hitSets && lastReps >= repMax && (!rirKnown || rirNum >= 1)) {
    const increment = baseWeight >= 135 ? 5 : 2.5;
    const nextWeightLb = round1(baseWeight + increment);
    return {
      nextWeightLb,
      nextReps: repMin,
      nextSets: targetSets,
      repMin,
      repMax,
      action: 'increase_weight',
      label: `+${increment} lb → ${targetSets}×${repMin} @ ${nextWeightLb} lb`,
      reason: `Hit ${lastSets}×${lastReps} @ ${lastWeight} lb (top of ${repMin}–${repMax} range). Add load and reset reps.`,
      overload: {
        label: `Hit ${lastSets}×${lastReps} @ ${lastWeight} lb — move up to ${nextWeightLb} lb`,
        suggestedWeightLb: nextWeightLb,
      },
    };
  }

  // Target sets met but top of range not yet reached -> add a rep
  if (hitSets && lastReps >= repMin) {
    const nextReps = Math.min(repMax, lastReps + 1);
    const base = queuedWeight > 0 ? Math.max(queuedWeight, lastWeight) : lastWeight;
    if (nextReps > lastReps) {
      return {
        nextWeightLb: base,
        nextReps,
        nextSets: targetSets,
        repMin,
        repMax,
        action: 'add_reps',
        label: `+1 rep → ${targetSets}×${nextReps} @ ${base} lb`,
        reason: `Last session: ${lastSets}×${lastReps} @ ${lastWeight} lb. Climb ${repMin}–${repMax} reps before adding weight.`,
        overload: {
          label: `Beat last session — aim for ${nextReps} reps @ ${base} lb`,
          suggestedReps: nextReps,
        },
      };
    }
  }

  // Missed target sets / reps / RIR 0 -> repeat target and build back up
  const reason =
    rirKnown && rirNum < 1 && lastReps >= repMax
      ? `Hit ${lastReps} reps but at RIR ${last.rir || '0'} — repeat ${baseWeight} lb and own the range first.`
      : `Last: ${lastSets}×${lastReps} @ ${lastWeight} lb. Stay at ${baseWeight} lb and build up to ${targetSets}×${repMin}.`;
  return {
    nextWeightLb: baseWeight,
    nextReps: repMin,
    nextSets: targetSets,
    repMin,
    repMax,
    action: 'hold',
    label: `Repeat ${targetSets}×${repMin} @ ${baseWeight} lb`,
    reason,
  };
}
