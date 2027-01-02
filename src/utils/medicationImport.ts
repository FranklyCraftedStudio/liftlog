import type { MedicationHistoryRow, WeeklySummaryRow } from '../types.ts';

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const WEEKDAY_RE = '(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\\.?';
const MONTH_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isoFromParts(year: number, monthIndex: number, day: number): string | null {
  const dt = new Date(Date.UTC(year, monthIndex, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== monthIndex ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

function isoToUtcMs(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getTime();
}

function dayDiff(aIso: string, bIso: string): number {
  return Math.round((isoToUtcMs(aIso) - isoToUtcMs(bIso)) / 86_400_000);
}

/** Picks the year for a month/day pair that lands closest to the reference date. */
function nearestYearIso(monthIndex: number, day: number, referenceIso: string): string | null {
  const refYear = Number(referenceIso.slice(0, 4));
  let bestIso: string | null = null;
  let bestDist = Infinity;
  for (const year of [refYear - 1, refYear, refYear + 1]) {
    const iso = isoFromParts(year, monthIndex, day);
    if (!iso) continue;
    const dist = Math.abs(dayDiff(iso, referenceIso));
    if (dist < bestDist) {
      bestDist = dist;
      bestIso = iso;
    }
  }
  return bestIso;
}

/** Resolves a "Wk of Dec 27" (or "Wk of Dec 27 2026") tab label to its Sunday ISO date. */
export function resolveWeekLabelStart(label: string, referenceIso: string): string | null {
  const m = label.trim().match(new RegExp(`^Wk of\\s+${MONTH_RE}\\s+(\\d{1,2})(?:,?\\s*(\\d{4}))?`, 'i'));
  if (!m) return null;
  const monthIndex = MONTHS[m[1].slice(0, 3).toLowerCase()];
  if (monthIndex === undefined) return null;
  const day = Number(m[2]);
  if (!Number.isFinite(day) || day < 1 || day > 31) return null;
  if (m[3]) return isoFromParts(Number(m[3]), monthIndex, day);
  return nearestYearIso(monthIndex, day, referenceIso);
}

/** Extracts a dose in mg from strings like "3.50 mg (+0.5 mg)" or "3.5". */
export function parseDoseMgFromText(text: string): number | null {
  const cleaned = String(text || '').trim();
  if (!cleaned) return null;
  if (/^(pending|—|-|n\/a|none)$/i.test(cleaned)) return null;
  const match =
    cleaned.match(/^(\d+(?:\.\d+)?)\s*mg\b/i) ||
    cleaned.match(/^(\d+(?:\.\d+)?)$/) ||
    cleaned.match(/(\d+(?:\.\d+)?)\s*mg\b/i);
  if (!match) return null;
  const mg = Number(match[1]);
  if (!Number.isFinite(mg) || mg <= 0 || mg > 100) return null;
  return Math.round(mg * 100) / 100;
}

/** Finds an explicit injection date hint such as "taken Mon Dec 28" inside a dose note. */
export function extractTakenDateFromNote(note: string, weekStartIso: string): string | null {
  const text = String(note || '');
  const taken = text.match(
    new RegExp(`\\btaken\\s+(?:on\\s+)?(?:${WEEKDAY_RE},?\\s+)?${MONTH_RE},?\\s+(\\d{1,2})\\b`, 'i')
  );
  if (taken) {
    const monthIndex = MONTHS[taken[1].slice(0, 3).toLowerCase()];
    const day = Number(taken[2]);
    if (monthIndex !== undefined && day >= 1 && day <= 31) {
      const refYear = Number(weekStartIso.slice(0, 4));
      let bestIso: string | null = null;
      let bestDist = Infinity;
      for (const year of [refYear - 1, refYear, refYear + 1]) {
        const iso = isoFromParts(year, monthIndex, day);
        if (!iso) continue;
        const dist = Math.abs(dayDiff(iso, weekStartIso));
        if (dist < bestDist) {
          bestDist = dist;
          bestIso = iso;
        }
      }
      // Only trust the hint if it falls inside/adjacent to the labelled week.
      if (bestIso) {
        const delta = dayDiff(bestIso, weekStartIso);
        if (delta >= -1 && delta <= 7) return bestIso;
      }
    }
  }
  const numeric = text.match(/\btaken\s+(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/i);
  if (numeric) {
    const monthIndex = Number(numeric[1]) - 1;
    const day = Number(numeric[2]);
    let year = numeric[3] ? Number(numeric[3]) : Number(weekStartIso.slice(0, 4));
    if (year < 100) year += 2000;
    const iso = isoFromParts(year, monthIndex, day);
    if (iso) {
      const delta = dayDiff(iso, weekStartIso);
      if (delta >= -1 && delta <= 7) return iso;
    }
  }
  return null;
}

/**
 * Converts the Dashboard's weekly Reta dose summaries (returned inside `stats.weeks`
 * even by older Apps Script deployments) into importable medication log rows.
 */
export function parseWeeklyRetaDoseImports(
  weeks: WeeklySummaryRow[],
  referenceIso: string,
  medicationName = 'Retatrutide'
): MedicationHistoryRow[] {
  const rows: MedicationHistoryRow[] = [];
  const seen = new Set<string>();
  for (const week of weeks || []) {
    if (!week || !week.retaDose) continue;
    const doseMg = parseDoseMgFromText(week.retaDose);
    if (doseMg === null) continue;
    const weekStart = resolveWeekLabelStart(week.week, referenceIso);
    if (!weekStart) continue;
    const date = extractTakenDateFromNote(week.retaDose, weekStart) ?? weekStart;
    const entryId = `sheet-legacy-summary-${date}-${doseMg}`;
    if (seen.has(entryId)) continue;
    seen.add(entryId);
    rows.push({
      entryId,
      date,
      time: '12:00',
      medication: medicationName,
      doseMg,
      site: '',
      sideEffects: '',
      foodNoise: 0,
      notes: `Imported from sheet (${week.week}): ${week.retaDose}`,
    });
  }
  return rows;
}
