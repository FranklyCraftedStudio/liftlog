import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ChevronRight,
  Plus,
  Syringe,
  TrendingUp,
  X,
} from 'lucide-react';
import type { MedicationLogEntry, MedicationLogPayload } from '../types';
import {
  DEFAULT_MEDICATION_CADENCE_DAYS,
  DEFAULT_MEDICATION_HALF_LIFE_DAYS,
  MEDICATION_SITES,
  computeMedicationLevelCurve,
  formatDoseMg,
  recommendNextInjectionSite,
  sortMedicationEntries,
  summarizeMedication,
} from '../utils/medication';
import { triggerHaptic } from '../utils/feedback';

interface RetaTrendCardProps {
  entries: MedicationLogEntry[];
  medicationName?: string;
  cadenceDays?: number;
  selectedDate: string;
  todayIso: string;
  hapticsEnabled?: boolean;
  onLogMedication?: (payload: Omit<MedicationLogPayload, 'type'>) => void;
  onOpenFullTracker?: () => void;
}

const RETA_DOSE_PRESETS = [1, 2, 4, 6, 8, 10, 12] as const;

function nowTimeLabel(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatShortDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const fromMs = new Date(`${fromIso}T12:00:00Z`).getTime();
  const toMs = new Date(`${toIso}T12:00:00Z`).getTime();
  return Math.round((toMs - fromMs) / 86_400_000);
}

export const RetaTrendCard: React.FC<RetaTrendCardProps> = ({
  entries,
  medicationName = 'Retatrutide',
  cadenceDays = DEFAULT_MEDICATION_CADENCE_DAYS,
  selectedDate,
  todayIso,
  hapticsEnabled = true,
  onLogMedication,
  onOpenFullTracker,
}) => {
  const safeCadence = Math.max(1, cadenceDays);
  const referenceDate = selectedDate || todayIso;
  const isViewingToday = referenceDate === todayIso;

  const sorted = useMemo(() => sortMedicationEntries(entries), [entries]);
  const summary = useMemo(
    () => summarizeMedication(entries, referenceDate, { cadenceDays: safeCadence }),
    [entries, referenceDate, safeCadence]
  );
  const curve = useMemo(
    () =>
      computeMedicationLevelCurve(entries, {
        todayIso: referenceDate,
        cadenceDays: safeCadence,
        historyDays: 28,
        projectionDays: 14,
      }),
    [entries, referenceDate, safeCadence]
  );
  const recommendedSite = useMemo(() => recommendNextInjectionSite(sorted), [sorted]);

  const [showQuickLog, setShowQuickLog] = useState(false);
  const [doseDraft, setDoseDraft] = useState<number>(sorted[0]?.payload.doseMg ?? 2);
  const [dateDraft, setDateDraft] = useState<string>(referenceDate);
  const [siteDraft, setSiteDraft] = useState<string>(recommendedSite);

  const openQuickLog = () => {
    triggerHaptic(8, hapticsEnabled);
    setDoseDraft(sorted[0]?.payload.doseMg ?? 2);
    setDateDraft(referenceDate);
    setSiteDraft(recommendedSite);
    setShowQuickLog(true);
  };

  const handleQuickLogSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onLogMedication) return;
    const safeDose = Math.max(0.1, Math.round(doseDraft * 100) / 100);
    if (!dateDraft || Number.isNaN(safeDose)) return;
    triggerHaptic(14, hapticsEnabled);
    onLogMedication({
      date: dateDraft,
      time: nowTimeLabel(),
      medication: medicationName || 'Retatrutide',
      doseMg: safeDose,
      site: siteDraft || recommendedSite,
      sideEffects: [],
      foodNoise: 0,
      notes: '',
    });
    setShowQuickLog(false);
  };

  // Cycle progress between last dose and next scheduled dose
  const cycleProgress = useMemo(() => {
    if (!summary.lastDose) {
      return { elapsedDays: 0, pct: 0, label: 'No active cycle' };
    }
    const elapsed = Math.max(0, daysBetweenIso(summary.lastDose.payload.date, referenceDate));
    const pct = Math.min(100, Math.round((elapsed / safeCadence) * 100));
    const dayNumber = Math.min(elapsed + 1, safeCadence);
    const label =
      elapsed >= safeCadence
        ? elapsed === safeCadence
          ? `Day ${safeCadence} of ${safeCadence} · Due today`
          : `Day ${elapsed} · ${elapsed - safeCadence}d overdue`
        : `Day ${dayNumber} of ${safeCadence}`;
    return { elapsedDays: elapsed, pct, label };
  }, [summary.lastDose, referenceDate, safeCadence]);

  const activePctOfPeak = useMemo(() => {
    if (curve.peakLevelMg <= 0) return 0;
    return Math.min(100, Math.round((curve.currentLevelMg / curve.peakLevelMg) * 100));
  }, [curve.currentLevelMg, curve.peakLevelMg]);

  // Status badge
  const statusChip = useMemo(() => {
    if (!summary.nextDoseDate || summary.daysUntilNextDose === null) {
      return {
        label: 'Not started',
        cls: 'border-zinc-700 bg-zinc-950/80 text-zinc-400',
        isAlert: false,
      };
    }
    if (summary.daysUntilNextDose <= 0) {
      const overdue = Math.abs(summary.daysUntilNextDose);
      return {
        label: overdue === 0 ? 'Dose due today' : `Due ${overdue}d ago`,
        cls: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
        isAlert: true,
      };
    }
    return {
      label: `Next in ${summary.daysUntilNextDose}d`,
      cls: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
      isAlert: false,
    };
  }, [summary.nextDoseDate, summary.daysUntilNextDose]);

  // SVG chart geometry
  const chart = useMemo(() => {
    const series = curve.series;
    if (series.length === 0) return null;
    const width = 320;
    const height = 108;
    const padX = 8;
    const padTop = 12;
    const padBottom = 18;
    const maxLevel = Math.max(1, ...series.map((p) => p.levelMg)) * 1.15;
    const coords = series.map((pt, idx) => ({
      ...pt,
      x: padX + (idx / Math.max(1, series.length - 1)) * (width - padX * 2),
      y: height - padBottom - (pt.levelMg / maxLevel) * (height - padTop - padBottom),
    }));
    const pastPoints = coords.filter((p) => !p.projected);
    const projectionStartIdx = Math.max(0, pastPoints.length - 1);
    const projectionPoints = coords.slice(projectionStartIdx);
    const toPath = (pts: typeof coords) =>
      pts
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' ');
    const pastPath = toPath(pastPoints.length > 0 ? pastPoints : coords.slice(0, 1));
    const projectedPath = toPath(projectionPoints);
    const todayPoint =
      coords.find((p) => p.date === referenceDate) ?? pastPoints[pastPoints.length - 1];
    const lastPastX =
      pastPoints[pastPoints.length - 1]?.x ?? todayPoint?.x ?? padX;
    const areaPath = `${pastPath} L ${lastPastX.toFixed(1)} ${height - padBottom} L ${padX} ${height - padBottom} Z`;
    const doseMarkers = coords.filter(
      (p) =>
        !p.projected &&
        sorted.some((e) => e.payload.date === p.date && e.payload.doseMg > 0)
    );
    const firstLabel = series[0]?.date ? formatShortDate(series[0].date) : '';
    const lastLabel = series[series.length - 1]?.date
      ? formatShortDate(series[series.length - 1].date)
      : '';
    return {
      width,
      height,
      padBottom,
      pastPath,
      areaPath,
      projectedPath,
      todayPoint,
      doseMarkers,
      firstLabel,
      lastLabel,
    };
  }, [curve.series, sorted, referenceDate]);

  const displayTitle =
    medicationName.trim().toLowerCase() === 'retatrutide'
      ? 'Reta Trend'
      : `${medicationName.trim()} Trend`;

  return (
    <section className="relative overflow-hidden rounded-2xl border border-sky-500/30 bg-gradient-to-b from-sky-500/12 via-zinc-900/95 to-zinc-900/95 p-3.5 shadow-lg shadow-black/30">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-sky-500/35 bg-sky-500/15 text-sky-300">
            <Syringe className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-sm font-extrabold tracking-tight text-white">
                {displayTitle}
              </h2>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider ${statusChip.cls}`}
              >
                {statusChip.isAlert && <AlertTriangle className="h-2.5 w-2.5" />}
                {statusChip.label}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">
              {medicationName} · every {safeCadence === 1 ? 'day' : `${safeCadence}d`} · ~
              {DEFAULT_MEDICATION_HALF_LIFE_DAYS}d half-life
            </p>
          </div>
        </div>

        {onLogMedication && (
          <button
            type="button"
            onClick={() => (showQuickLog ? setShowQuickLog(false) : openQuickLog())}
            className="flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 px-2.5 text-[11px] font-extrabold text-sky-200 transition hover:bg-sky-500/25 active:scale-95"
          >
            {showQuickLog ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{showQuickLog ? 'Close' : 'Log Dose'}</span>
          </button>
        )}
      </div>

      {/* Clear Active Dose Tracker Hero */}
      <div className="mt-3 rounded-xl border border-zinc-800/90 bg-zinc-950/85 p-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              {isViewingToday ? 'Active Level Today' : `Active Level · ${formatShortDate(referenceDate)}`}
            </p>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-black leading-none tabular-nums text-sky-300">
                {curve.currentLevelMg > 0 ? formatDoseMg(curve.currentLevelMg) : '0 mg'}
              </span>
              {curve.peakLevelMg > 0 && (
                <span className="text-[11px] font-bold tabular-nums text-zinc-400">
                  ({activePctOfPeak}% of {formatDoseMg(curve.peakLevelMg)} peak)
                </span>
              )}
            </div>
          </div>
          <div className="text-right">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
              Cycle Window
            </p>
            <p
              className={`mt-0.5 text-[11px] font-extrabold tabular-nums ${
                summary.isDue ? 'text-amber-300' : 'text-zinc-200'
              }`}
            >
              {cycleProgress.label}
            </p>
          </div>
        </div>

        {/* Active Dose Cycle Bar */}
        <div className="mt-2.5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                summary.isDue
                  ? 'bg-gradient-to-r from-amber-500 to-amber-300'
                  : 'bg-gradient-to-r from-sky-500 to-emerald-400'
              }`}
              style={{
                width: `${summary.lastDose ? Math.max(6, cycleProgress.pct) : 0}%`,
              }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-[9px] font-semibold text-zinc-500">
            <span>
              {summary.lastDose
                ? `Injected ${formatShortDate(summary.lastDose.payload.date)}`
                : 'No doses logged'}
            </span>
            <span>
              {summary.nextDoseDate
                ? `Next target ${formatShortDate(summary.nextDoseDate)}`
                : `Every ${safeCadence}d`}
            </span>
          </div>
        </div>

        {/* 3-Column Active Dose Stats */}
        <div className="mt-3 grid grid-cols-3 gap-1.5 border-t border-zinc-800/80 pt-2.5">
          <div className="rounded-lg bg-zinc-900/90 px-2 py-1.5">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">Last Dose</p>
            <p className="mt-0.5 text-xs font-extrabold tabular-nums text-white">
              {summary.lastDose ? formatDoseMg(summary.lastDose.payload.doseMg) : '—'}
            </p>
            <p className="truncate text-[9px] text-zinc-500">
              {summary.lastDose ? formatShortDate(summary.lastDose.payload.date) : 'None yet'}
            </p>
          </div>
          <div className="rounded-lg bg-zinc-900/90 px-2 py-1.5">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">Next Site</p>
            <p className="mt-0.5 truncate text-xs font-extrabold text-sky-200">
              {recommendedSite.replace('Abdomen', 'Abd.')}
            </p>
            <p className="truncate text-[9px] text-zinc-500">
              {summary.nextDoseDate ? formatShortDate(summary.nextDoseDate) : 'Rotation ready'}
            </p>
          </div>
          <div className="rounded-lg bg-zinc-900/90 px-2 py-1.5">
            <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">Dose Streak</p>
            <p className="mt-0.5 text-xs font-extrabold tabular-nums text-emerald-300">
              {curve.doseCount > 0
                ? curve.weeksAtCurrentDose > 0
                  ? `${curve.weeksAtCurrentDose} wk${curve.weeksAtCurrentDose === 1 ? '' : 's'}`
                  : `${curve.doseCount} dose${curve.doseCount === 1 ? '' : 's'}`
                : '—'}
            </p>
            <p className="truncate text-[9px] text-zinc-500">
              {curve.doseCount > 0
                ? `${curve.doseCount} total logged`
                : 'Start tracking'}
            </p>
          </div>
        </div>
      </div>

      {/* Inline Quick Log Drawer */}
      {showQuickLog && onLogMedication && (
        <form
          onSubmit={handleQuickLogSubmit}
          className="mt-3 space-y-2.5 rounded-xl border border-sky-500/35 bg-zinc-950/90 p-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-sky-300">
              Quick Log {medicationName}
            </span>
            <span className="text-[10px] text-zinc-500">Defaults to {formatShortDate(dateDraft)}</span>
          </div>

          {/* Preset dose pills */}
          <div className="flex flex-wrap gap-1.5">
            {RETA_DOSE_PRESETS.map((mg) => {
              const active = Math.abs(doseDraft - mg) < 0.01;
              return (
                <button
                  key={mg}
                  type="button"
                  onClick={() => {
                    triggerHaptic(6, hapticsEnabled);
                    setDoseDraft(mg);
                  }}
                  className={`min-h-[32px] rounded-lg border px-2.5 text-[11px] font-extrabold tabular-nums transition active:scale-95 ${
                    active
                      ? 'border-sky-400 bg-sky-500/25 text-white'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  {mg} mg
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="block">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-zinc-500">
                Dose (mg)
              </span>
              <input
                type="number"
                step="0.25"
                min="0.1"
                max="30"
                value={doseDraft}
                onChange={(e) => setDoseDraft(parseFloat(e.target.value) || 0)}
                className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs font-bold tabular-nums text-white focus:border-sky-500 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-zinc-500">
                Date
              </span>
              <input
                type="date"
                max={todayIso}
                value={dateDraft}
                onChange={(e) => setDateDraft(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs font-bold text-white focus:border-sky-500 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-zinc-500">
                Site
              </span>
              <select
                value={siteDraft}
                onChange={(e) => setSiteDraft(e.target.value)}
                className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-1.5 py-1.5 text-xs font-bold text-white focus:border-sky-500 focus:outline-none"
              >
                {MEDICATION_SITES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setShowQuickLog(false)}
              className="min-h-[36px] rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-bold text-zinc-400 transition hover:text-zinc-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex min-h-[36px] items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 text-xs font-extrabold text-zinc-950 transition hover:bg-sky-400 active:scale-95"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={3} />
              <span>Save {formatDoseMg(doseDraft)}</span>
            </button>
          </div>
        </form>
      )}

      {/* Reta Trend Chart */}
      <div className="mt-3 rounded-xl border border-zinc-800/90 bg-zinc-950/85 p-3">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
            <TrendingUp className="h-3 w-3 text-sky-400" />
            <span>28d Level Trend + 14d Forecast</span>
          </span>
          {curve.peakLevelMg > 0 && (
            <span className="text-[10px] font-bold tabular-nums text-sky-300">
              Peak {formatDoseMg(curve.peakLevelMg)}
            </span>
          )}
        </div>

        {chart && summary.doseCount > 0 ? (
          <>
            <svg
              viewBox={`0 0 ${chart.width} ${chart.height}`}
              className="h-28 w-full overflow-visible"
              role="img"
              aria-label={`${medicationName} estimated active level trend curve`}
            >
              <defs>
                <linearGradient id="retaHomeAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              <line
                x1="8"
                y1={chart.height - chart.padBottom}
                x2={chart.width - 8}
                y2={chart.height - chart.padBottom}
                stroke="#27272a"
                strokeDasharray="3 3"
              />
              <line
                x1="8"
                y1="12"
                x2={chart.width - 8}
                y2="12"
                stroke="#1f2937"
                strokeDasharray="3 3"
              />

              {chart.todayPoint && (
                <line
                  x1={chart.todayPoint.x}
                  y1="8"
                  x2={chart.todayPoint.x}
                  y2={chart.height - chart.padBottom}
                  stroke="#10b981"
                  strokeOpacity="0.4"
                  strokeDasharray="2 2"
                />
              )}

              <path d={chart.areaPath} fill="url(#retaHomeAreaGrad)" />

              <path
                d={chart.pastPath}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {chart.projectedPath && (
                <path
                  d={chart.projectedPath}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2"
                  strokeDasharray="5 4"
                  strokeOpacity="0.7"
                  strokeLinecap="round"
                />
              )}

              {chart.doseMarkers.map((p) => (
                <circle
                  key={`home-dose-${p.date}`}
                  cx={p.x}
                  cy={p.y}
                  r="3.2"
                  fill="#0ea5e9"
                  stroke="#082f49"
                  strokeWidth="1.3"
                />
              ))}

              {chart.todayPoint && (
                <>
                  <circle
                    cx={chart.todayPoint.x}
                    cy={chart.todayPoint.y}
                    r="6.5"
                    fill="#10b981"
                    fillOpacity="0.2"
                  />
                  <circle
                    cx={chart.todayPoint.x}
                    cy={chart.todayPoint.y}
                    r="3.8"
                    fill="#10b981"
                    stroke="#052e16"
                    strokeWidth="1.5"
                  />
                </>
              )}

              <text x="8" y={chart.height - 4} fontSize="8" fill="#71717a">
                {chart.firstLabel}
              </text>
              {chart.todayPoint && (
                <text
                  x={chart.todayPoint.x}
                  y={chart.height - 4}
                  fontSize="8"
                  fontWeight="700"
                  fill="#34d399"
                  textAnchor="middle"
                >
                  {isViewingToday ? 'Today' : formatShortDate(referenceDate)}
                </text>
              )}
              <text
                x={chart.width - 8}
                y={chart.height - 4}
                fontSize="8"
                fill="#71717a"
                textAnchor="end"
              >
                {chart.lastLabel}
              </text>
            </svg>

            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-500">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-sky-400" />
                  Logged
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-0.5 w-3 border-t-2 border-dashed border-sky-400/80" />
                  Projected
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  {isViewingToday ? 'Today' : formatShortDate(referenceDate)}
                </span>
              </div>
              {onOpenFullTracker && (
                <button
                  type="button"
                  onClick={onOpenFullTracker}
                  className="inline-flex items-center gap-0.5 font-bold text-sky-300 transition hover:text-sky-200"
                >
                  <span>Full history</span>
                  <ChevronRight className="h-3 w-3" />
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-zinc-800 bg-zinc-900/50 px-4 py-5 text-center">
            <CalendarClock className="h-5 w-5 text-sky-400/80" />
            <p className="mt-1.5 text-xs font-bold text-zinc-200">
              No {medicationName} doses logged yet
            </p>
            <p className="mt-0.5 max-w-[260px] text-[10px] leading-relaxed text-zinc-500">
              Log your first dose to plot your active mg level, 14-day forecast, and injection
              cadence here.
            </p>
            {onLogMedication && !showQuickLog && (
              <button
                type="button"
                onClick={openQuickLog}
                className="mt-2.5 inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-sky-500/20 px-3 text-[11px] font-extrabold text-sky-200 ring-1 ring-sky-500/40 transition hover:bg-sky-500/30 active:scale-95"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Log First Dose</span>
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
