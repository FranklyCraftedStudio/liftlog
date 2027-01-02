import type { MedicationLogEntry } from '../types.ts';
import { round1, shiftIsoDate } from './date.ts';

export const MEDICATION_SITES = [
  'Left Abdomen',
  'Right Abdomen',
  'Left Thigh',
  'Right Thigh',
  'Left Arm',
  'Right Arm',
] as const;

export const SIDE_EFFECT_OPTIONS = [
  'Nausea',
  'Constipation',
  'Diarrhea',
  'Heartburn',
  'Fatigue',
  'Headache',
  'Dizziness',
  'Injection site reaction',
] as const;

/** Approximate terminal half-life for Retatrutide / GLP-1 class (days). */
export const DEFAULT_MEDICATION_HALF_LIFE_DAYS = 6;
export const DEFAULT_MEDICATION_CADENCE_DAYS = 7;

export interface MedicationDosePoint {
  date: string;
  time: string;
  doseMg: number;
  site: string;
}

export interface MedicationLevelPoint {
  date: string;
  levelMg: number;
  projected: boolean;
}

export interface MedicationLevelCurve {
  currentLevelMg: number;
  peakLevelMg: number;
  series: MedicationLevelPoint[];
  nextDoseDate: string | null;
  daysUntilNextDose: number | null;
  lastDose: MedicationLogEntry | null;
  doseCount: number;
  weeksAtCurrentDose: number;
}

function isoMs(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getTime();
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((isoMs(toIso) - isoMs(fromIso)) / 86_400_000);
}

/** Returns entries sorted newest-first by date/time. */
export function sortMedicationEntries(entries: MedicationLogEntry[]): MedicationLogEntry[] {
  return [...entries].sort((a, b) => {
    const dateCmp = b.payload.date.localeCompare(a.payload.date);
    if (dateCmp !== 0) return dateCmp;
    return (b.payload.time || '').localeCompare(a.payload.time || '');
  });
}

/** Decayed active medication level (mg-equivalent) at a given ISO date. */
export function calculateActiveLevelMg(
  entries: MedicationLogEntry[],
  atIso: string,
  halfLifeDays = DEFAULT_MEDICATION_HALF_LIFE_DAYS
): number {
  const safeHalfLife = Math.max(0.5, halfLifeDays);
  let total = 0;
  for (const e of entries) {
    if (e.payload.date > atIso) continue;
    const daysElapsed = Math.max(0, daysBetween(e.payload.date, atIso));
    total += Math.max(0, e.payload.doseMg) * Math.pow(0.5, daysElapsed / safeHalfLife);
  }
  return round1(total);
}

/**
 * Picks the next injection site in the rotation, preferring the next site in sequence
 * and skipping sites used in the last two injections.
 */
export function recommendNextInjectionSite(entries: MedicationLogEntry[]): string {
  const ordered = sortMedicationEntries(entries).reverse();
  const last = ordered[ordered.length - 1];
  if (!last) return MEDICATION_SITES[0];

  const recentSites = ordered.slice(-2).map((e) => e.payload.site);
  const lastIdx = MEDICATION_SITES.indexOf(
    last.payload.site as (typeof MEDICATION_SITES)[number]
  );
  const startIdx = lastIdx >= 0 ? lastIdx + 1 : 0;
  for (let offset = 0; offset < MEDICATION_SITES.length; offset++) {
    const candidate = MEDICATION_SITES[(startIdx + offset) % MEDICATION_SITES.length];
    if (!recentSites.includes(candidate)) return candidate;
  }
  return MEDICATION_SITES[startIdx % MEDICATION_SITES.length];
}

/**
 * Builds a decayed medication level curve (past 28 days + projected days assuming the
 * user keeps their current cadence and dose).
 */
export function computeMedicationLevelCurve(
  entries: MedicationLogEntry[],
  options: {
    todayIso: string;
    halfLifeDays?: number;
    cadenceDays?: number;
    historyDays?: number;
    projectionDays?: number;
  }
): MedicationLevelCurve {
  const todayIso = options.todayIso;
  const halfLife = Math.max(0.5, options.halfLifeDays ?? DEFAULT_MEDICATION_HALF_LIFE_DAYS);
  const cadence = Math.max(1, options.cadenceDays ?? DEFAULT_MEDICATION_CADENCE_DAYS);
  const historyDays = options.historyDays ?? 28;
  const projectionDays = options.projectionDays ?? 14;

  const sorted = sortMedicationEntries(entries);
  const takenSorted = sorted.filter((e) => e.payload.date <= todayIso);
  const lastDose = takenSorted[0] ?? null;
  const doseCount = takenSorted.length;

  // Next scheduled dose date from the most recent dose
  let nextDoseDate: string | null = null;
  if (lastDose) {
    const scheduled = shiftIsoDate(lastDose.payload.date, cadence);
    nextDoseDate = scheduled < todayIso ? todayIso : scheduled;
  }

  // Projected future doses (generic cadence continuation)
  const projectedDoses: MedicationDosePoint[] = [];
  if (lastDose && lastDose.payload.doseMg > 0) {
    let cursor = nextDoseDate ?? todayIso;
    for (let i = 0; i < 8; i++) {
      if (isoMs(cursor) > isoMs(shiftIsoDate(todayIso, projectionDays))) break;
      projectedDoses.push({
        date: cursor,
        time: lastDose.payload.time || '12:00',
        doseMg: lastDose.payload.doseMg,
        site: lastDose.payload.site,
      });
      cursor = shiftIsoDate(cursor, cadence);
    }
  }

  const allDoses: MedicationDosePoint[] = [
    ...takenSorted.map((e) => ({
      date: e.payload.date,
      time: e.payload.time,
      doseMg: e.payload.doseMg,
      site: e.payload.site,
    })),
    ...projectedDoses,
  ];

  const series: MedicationLevelPoint[] = [];
  const startIso = shiftIsoDate(todayIso, -(historyDays - 1));
  const totalDays = historyDays + projectionDays;
  for (let i = 0; i < totalDays; i++) {
    const date = shiftIsoDate(startIso, i);
    let level = 0;
    for (const dose of allDoses) {
      if (dose.date > date) continue;
      const elapsed = Math.max(0, daysBetween(dose.date, date));
      level += dose.doseMg * Math.pow(0.5, elapsed / halfLife);
    }
    series.push({
      date,
      levelMg: round1(level),
      projected: date > todayIso,
    });
  }

  // Current level uses only real logged doses (not projections)
  const currentLevel = calculateActiveLevelMg(entries, todayIso, halfLife);
  const peakLevelMg = series.reduce((max, pt) => Math.max(max, pt.levelMg), 0);

  // Weeks at the current dose (counting back consecutive taken doses at the same mg)
  let weeksAtCurrentDose = 0;
  if (lastDose) {
    let streak = 0;
    for (const e of takenSorted) {
      if (Math.abs(e.payload.doseMg - lastDose.payload.doseMg) < 0.01) streak += 1;
      else break;
    }
    const spanDays =
      streak <= 1
        ? 0
        : Math.abs(
            daysBetween(
              takenSorted[streak - 1].payload.date,
              takenSorted[0].payload.date
            )
          );
    weeksAtCurrentDose = round1(Math.max(streak - 1, spanDays / 7));
  }

  return {
    currentLevelMg: round1(currentLevel),
    peakLevelMg: round1(peakLevelMg),
    series,
    nextDoseDate,
    daysUntilNextDose: nextDoseDate ? daysBetween(todayIso, nextDoseDate) : null,
    lastDose,
    doseCount,
    weeksAtCurrentDose,
  };
}

export interface MedicationSummary {
  lastDose: MedicationLogEntry | null;
  previousDose: MedicationLogEntry | null;
  doseCount: number;
  nextDoseDate: string | null;
  daysUntilNextDose: number | null;
  isDue: boolean;
  avgFoodNoise7d: number | null;
  avgFoodNoisePrior7d: number | null;
  topSideEffects: Array<{ name: string; count: number }>;
  recommendedSite: string;
  currentLevelMg: number;
}

export function summarizeMedication(
  entries: MedicationLogEntry[],
  todayIso: string,
  options?: { halfLifeDays?: number; cadenceDays?: number }
): MedicationSummary {
  const sorted = sortMedicationEntries(entries);
  const takenSorted = sorted.filter((e) => e.payload.date <= todayIso);
  const cadence = Math.max(1, options?.cadenceDays ?? DEFAULT_MEDICATION_CADENCE_DAYS);
  const curve = computeMedicationLevelCurve(entries, {
    todayIso,
    halfLifeDays: options?.halfLifeDays,
    cadenceDays: cadence,
    historyDays: 7,
    projectionDays: 0,
  });

  const noise7 = takenSorted.filter(
    (e) => e.payload.date <= todayIso && e.payload.date >= shiftIsoDate(todayIso, -6) && e.payload.foodNoise > 0
  );
  const noisePrior = takenSorted.filter(
    (e) =>
      e.payload.date < shiftIsoDate(todayIso, -6) &&
      e.payload.date >= shiftIsoDate(todayIso, -13) &&
      e.payload.foodNoise > 0
  );
  const avg = (arr: MedicationLogEntry[]) =>
    arr.length > 0
      ? round1(arr.reduce((s, e) => s + e.payload.foodNoise, 0) / arr.length)
      : null;

  const counts = new Map<string, number>();
  for (const e of takenSorted) {
    if (e.payload.date < shiftIsoDate(todayIso, -13)) continue;
    for (const se of e.payload.sideEffects || []) {
      if (!se || se === 'None') continue;
      counts.set(se, (counts.get(se) ?? 0) + 1);
    }
  }
  const topSideEffects = Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  return {
    lastDose: takenSorted[0] ?? null,
    previousDose: takenSorted[1] ?? null,
    doseCount: takenSorted.length,
    nextDoseDate: curve.nextDoseDate,
    daysUntilNextDose: curve.daysUntilNextDose,
    isDue: curve.daysUntilNextDose !== null && curve.daysUntilNextDose <= 0,
    avgFoodNoise7d: avg(noise7),
    avgFoodNoisePrior7d: avg(noisePrior),
    topSideEffects,
    recommendedSite: recommendNextInjectionSite(takenSorted),
    currentLevelMg: curve.currentLevelMg,
  };
}

export function formatDoseMg(mg: number): string {
  const safe = Math.max(0, round1(mg));
  return `${Number.isInteger(safe) ? safe.toFixed(0) : safe.toFixed(2).replace(/0$/, '')} mg`;
}

export function buildMedicationReportText(
  entries: MedicationLogEntry[],
  options: { generatedAt?: string; todayIso: string; cadenceDays?: number }
): string {
  const sorted = sortMedicationEntries(entries);
  const summary = summarizeMedication(entries, options.todayIso, {
    cadenceDays: options.cadenceDays,
  });
  const first = sorted[sorted.length - 1]?.payload.date ?? '—';
  const last = sorted[0]?.payload.date ?? '—';
  const lines: string[] = [];
  lines.push('LiftLog GLP-1 / Medication Report');
  lines.push(`Generated: ${options.generatedAt ?? new Date().toISOString().slice(0, 10)}`);
  lines.push(`Period: ${first} → ${last} (${sorted.length} dose${sorted.length === 1 ? '' : 's'})`);
  lines.push('');
  if (summary.lastDose) {
    lines.push(
      `Last dose: ${summary.lastDose.payload.medication} ${formatDoseMg(summary.lastDose.payload.doseMg)} on ${summary.lastDose.payload.date} (${summary.lastDose.payload.site})`
    );
  }
  lines.push(`Estimated active level today: ${summary.currentLevelMg} mg-equivalent`);
  lines.push(
    summary.nextDoseDate
      ? `Next dose: ${summary.nextDoseDate}${summary.daysUntilNextDose === 0 ? ' (due today)' : summary.daysUntilNextDose && summary.daysUntilNextDose < 0 ? ` (${Math.abs(summary.daysUntilNextDose)}d overdue)` : ` (in ${summary.daysUntilNextDose}d)`}`
      : 'Next dose: —'
  );
  if (summary.topSideEffects.length > 0) {
    lines.push(
      `Side effects (14d): ${summary.topSideEffects.map((s) => `${s.name} ×${s.count}`).join(', ')}`
    );
  } else {
    lines.push('Side effects (14d): none logged');
  }
  if (summary.avgFoodNoise7d !== null) {
    const prior =
      summary.avgFoodNoisePrior7d !== null ? ` (prior week ${summary.avgFoodNoisePrior7d}/10)` : '';
    lines.push(`Food noise (7d avg): ${summary.avgFoodNoise7d}/10${prior}`);
  }
  lines.push('');
  lines.push('Dose history (newest first):');
  for (const e of sorted) {
    const se = (e.payload.sideEffects || []).filter((x) => x && x !== 'None').join(', ');
    const site = e.payload.site ? ` · ${e.payload.site}` : '';
    const noise = e.payload.foodNoise > 0 ? ` · Food noise ${e.payload.foodNoise}/10` : '';
    lines.push(
      `- ${e.payload.date} ${e.payload.time} · ${e.payload.medication} ${formatDoseMg(e.payload.doseMg)}${site}${noise}${se ? ` · Side effects: ${se}` : ''}${e.payload.notes ? ` · ${e.payload.notes}` : ''}`
    );
  }
  return lines.join('\n');
}
