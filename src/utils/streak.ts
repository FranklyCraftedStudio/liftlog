import type { DailyNutritionStat, NutritionLogEntry, SessionLogEntry } from '../types.ts';
import { shiftIsoDate, toLocalISO } from './date.ts';

export interface StreakCarryover {
  /** Last ISO date (inclusive) covered by a carried-over streak from another app. */
  endDate: string;
  /** Number of consecutive days carried over ending on `endDate`. */
  days: number;
}

export interface ComputeStreakOptions {
  nutritionLog?: NutritionLogEntry[];
  dailyNutritionStats?: DailyNutritionStat[];
  carryover?: StreakCarryover;
}

/**
 * Default streak carryover from the user's previous app:
 * 35 prior days ending 2026-12-31 so logging food or a workout on 2027-01-01 = 36 days.
 */
export const DEFAULT_STREAK_CARRYOVER: StreakCarryover = {
  endDate: '2026-12-31',
  days: 35,
};

function addEntryDate(days: Set<string>, payloadDate?: string, loggedAt?: string): void {
  const trimmed = payloadDate?.trim();
  if (trimmed && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    days.add(trimmed);
    return;
  }
  if (loggedAt) {
    const t = new Date(loggedAt);
    if (!isNaN(t.getTime())) days.add(toLocalISO(t));
  }
}

/**
 * Consecutive days (local time) with at least one logged workout set or food entry.
 * If today has no log yet, the streak is still alive from yesterday.
 */
export function computeStreak(
  log: SessionLogEntry[],
  now: Date = new Date(),
  options?: ComputeStreakOptions
): number {
  const days = new Set<string>();
  for (const e of log) {
    addEntryDate(days, e.payload?.date, e.loggedAt);
  }
  for (const n of options?.nutritionLog ?? []) {
    addEntryDate(days, n.payload?.date, n.loggedAt);
  }
  for (const ds of options?.dailyNutritionStats ?? []) {
    if ((ds.meals > 0 || ds.calories > 0) && /^\d{4}-\d{2}-\d{2}$/.test(ds.date)) {
      days.add(ds.date);
    }
  }
  const carryover = options?.carryover;
  if (carryover && carryover.days > 0 && /^\d{4}-\d{2}-\d{2}$/.test(carryover.endDate)) {
    for (let i = 0; i < carryover.days; i++) {
      days.add(shiftIsoDate(carryover.endDate, -i));
    }
  }

  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!days.has(toLocalISO(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (days.has(toLocalISO(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}
