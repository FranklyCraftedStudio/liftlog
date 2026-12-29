import type { SessionLogEntry } from '../types';

function toLocalISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Consecutive days (local time) with at least one logged set.
 * If today has no log yet, the streak is still alive from yesterday.
 */
export function computeStreak(log: SessionLogEntry[], now: Date = new Date()): number {
  const days = new Set<string>();
  for (const e of log) {
    const payloadDate = e.payload?.date?.trim();
    if (payloadDate && /^\d{4}-\d{2}-\d{2}$/.test(payloadDate)) {
      days.add(payloadDate);
      continue;
    }
    const t = new Date(e.loggedAt);
    if (!isNaN(t.getTime())) days.add(toLocalISO(t));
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
