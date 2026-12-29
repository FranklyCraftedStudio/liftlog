import type { PersonalRecordRow, SessionLogEntry } from '../types';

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

export function formatWeightDelta(delta: number): string {
  const rounded = Math.round(delta * 10) / 10;
  const sign = rounded >= 0 ? '+' : '';
  return `${sign}${rounded} lb`;
}
