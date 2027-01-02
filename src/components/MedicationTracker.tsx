import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  FileText,
  Plus,
  Printer,
  Syringe,
  Trash2,
  X,
} from 'lucide-react';
import type { MedicationLogEntry, MedicationLogPayload } from '../types';
import {
  SIDE_EFFECT_OPTIONS,
  buildMedicationReportText,
  computeMedicationLevelCurve,
  formatDoseMg,
  recommendNextInjectionSite,
  sortMedicationEntries,
  summarizeMedication,
} from '../utils/medication';
import { triggerHaptic } from '../utils/feedback';

interface MedicationTrackerProps {
  entries: MedicationLogEntry[];
  medicationName?: string;
  cadenceDays?: number;
  todayIso: string;
  hapticsEnabled?: boolean;
  onLogMedication: (payload: Omit<MedicationLogPayload, 'type'>) => void;
  onDeleteMedication: (entry: MedicationLogEntry) => void;
}

const DOSE_PRESETS = [2.5, 5, 7.5, 10, 12.5, 15] as const;

function nowTimeLabel(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const MedicationTracker: React.FC<MedicationTrackerProps> = ({
  entries,
  medicationName = 'Retatrutide',
  cadenceDays = 7,
  todayIso,
  hapticsEnabled = true,
  onLogMedication,
  onDeleteMedication,
}) => {
  const sorted = useMemo(() => sortMedicationEntries(entries), [entries]);
  const summary = useMemo(
    () => summarizeMedication(entries, todayIso, { cadenceDays }),
    [entries, todayIso, cadenceDays]
  );
  const curve = useMemo(
    () =>
      computeMedicationLevelCurve(entries, {
        todayIso,
        cadenceDays,
        historyDays: 28,
        projectionDays: 14,
      }),
    [entries, todayIso, cadenceDays]
  );
  const recommendedSite = useMemo(
    () => recommendNextInjectionSite(sorted),
    [sorted]
  );

  const [showForm, setShowForm] = useState(entries.length === 0);
  const [date, setDate] = useState(todayIso);
  const [time, setTime] = useState(nowTimeLabel());
  const [medication, setMedication] = useState(medicationName);
  const [doseMg, setDoseMg] = useState<number>(sorted[0]?.payload.doseMg ?? 2.5);
  const [site, setSite] = useState(recommendedSite);
  const [sideEffects, setSideEffects] = useState<string[]>([]);
  const [foodNoise, setFoodNoise] = useState<number>(3);
  const [notes, setNotes] = useState('');
  const [copied, setCopied] = useState(false);

  const openForm = () => {
    setDate(todayIso);
    setTime(nowTimeLabel());
    setMedication(medicationName);
    setDoseMg(sorted[0]?.payload.doseMg ?? 2.5);
    setSite(recommendedSite);
    setSideEffects([]);
    setFoodNoise(3);
    setNotes('');
    setShowForm(true);
  };

  const toggleSideEffect = (name: string) => {
    triggerHaptic(6, hapticsEnabled);
    setSideEffects((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const safeDose = Math.max(0.1, Math.round(doseMg * 100) / 100);
    if (!medication.trim() || !date) return;
    onLogMedication({
      date,
      time: time || nowTimeLabel(),
      medication: medication.trim() || medicationName,
      doseMg: safeDose,
      site: site || recommendedSite,
      sideEffects: [...sideEffects],
      foodNoise: Math.max(1, Math.min(10, Math.round(foodNoise))),
      notes: notes.trim(),
    });
    setShowForm(false);
  };

  const reportText = useMemo(
    () =>
      buildMedicationReportText(entries, {
        todayIso,
        cadenceDays,
        generatedAt: new Date().toISOString().slice(0, 10),
      }),
    [entries, todayIso, cadenceDays]
  );

  const handleCopyReport = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(reportText)
        .then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2200);
        })
        .catch(() => undefined);
    }
  };

  const handleExportPdf = () => {
    if (typeof window === 'undefined') return;
    const amount = summary.lastDose
      ? `${summary.lastDose.payload.medication} ${formatDoseMg(summary.lastDose.payload.doseMg)}`
      : medicationName;
    const win = window.open('', '_blank');
    if (!win) {
      handleCopyReport();
      return;
    }
    win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>LiftLog Medication Report — ${escapeHtml(amount)}</title>
<style>
  body { font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif; color: #111827; margin: 32px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p.meta { color: #6b7280; font-size: 12px; margin: 0 0 18px; }
  pre { white-space: pre-wrap; font-family: inherit; font-size: 12.5px; line-height: 1.55; border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px; background: #f9fafb; }
  @media print { body { margin: 16mm; } }
</style>
</head>
<body>
  <h1>GLP-1 / Medication Summary</h1>
  <p class="meta">Generated by LiftLog on ${escapeHtml(todayIso)} · For discussion with your clinician — not medical advice.</p>
  <pre>${escapeHtml(reportText)}</pre>
</body>
</html>`);
    win.document.close();
    win.focus();
    window.setTimeout(() => {
      try {
        win.print();
      } catch {
        // User can still print from the opened window
      }
    }, 300);
  };

  // ---- Level curve geometry ----
  const chart = useMemo(() => {
    const series = curve.series;
    if (series.length === 0) return null;
    const width = 320;
    const height = 110;
    const padX = 8;
    const padTop = 12;
    const padBottom = 18;
    const maxLevel = Math.max(1, ...series.map((p) => p.levelMg)) * 1.12;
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
    const todayPoint = coords.find((p) => p.date === todayIso) ?? pastPoints[pastPoints.length - 1];
    const doseMarkers = coords.filter(
      (p) =>
        !p.projected &&
        sorted.some((e) => e.payload.date === p.date && e.payload.doseMg > 0)
    );
    const firstLabel = series[0]?.date.slice(5) ?? '';
    const lastLabel = series[series.length - 1]?.date.slice(5) ?? '';
    return {
      width,
      height,
      coords,
      pastPath,
      projectedPath,
      todayPoint,
      doseMarkers,
      firstLabel,
      lastLabel,
      maxLevel,
    };
  }, [curve.series, sorted, todayIso]);

  const statusChip = (() => {
    if (!summary.nextDoseDate || summary.daysUntilNextDose === null) {
      return { label: 'No schedule yet', cls: 'border-zinc-700 bg-zinc-900 text-zinc-400' };
    }
    if (summary.daysUntilNextDose <= 0) {
      const overdue = Math.abs(summary.daysUntilNextDose);
      return {
        label: overdue === 0 ? 'Dose due today' : `Due ${overdue}d ago`,
        cls: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
      };
    }
    return {
      label: `Next dose in ${summary.daysUntilNextDose}d`,
      cls: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
    };
  })();

  return (
    <section className="rounded-2xl border border-sky-500/30 bg-gradient-to-b from-sky-500/10 via-zinc-900/95 to-zinc-900/95 p-4 shadow-lg shadow-black/30">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <Syringe className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-zinc-100">
              Medication & GLP-1 Tracker
            </h3>
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            {medicationName} · every {cadenceDays === 1 ? 'day' : `${cadenceDays} days`} · est.
            active level today{' '}
            <strong className="text-sky-300">{formatDoseMg(summary.currentLevelMg)}</strong>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopyReport}
            title="Copy medication report"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950/80 text-zinc-300 transition hover:text-white active:scale-95"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            title="Export PDF report"
            className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-2.5 text-[11px] font-extrabold text-sky-200 transition active:scale-95"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Status summary grid */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
          <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">Last Dose</p>
          <p className="mt-0.5 text-sm font-extrabold text-white">
            {summary.lastDose
              ? `${formatDoseMg(summary.lastDose.payload.doseMg)} · ${summary.lastDose.payload.date}`
              : '—'}
          </p>
          <p className="truncate text-[10px] text-zinc-500">
            {summary.lastDose
              ? summary.lastDose.payload.site || 'Imported / site not recorded'
              : 'Log your first dose below'}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
          <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">Schedule</p>
          <span
            className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${statusChip.cls}`}
          >
            {summary.isDue && <AlertTriangle className="mr-1 h-3 w-3" />}
            {statusChip.label}
          </span>
          <p className="mt-1 text-[10px] text-zinc-500">
            {summary.nextDoseDate ? `Target: ${summary.nextDoseDate}` : 'No next dose yet'}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
          <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">Food Noise (7d)</p>
          <p className="mt-0.5 text-sm font-extrabold text-white">
            {summary.avgFoodNoise7d !== null ? `${summary.avgFoodNoise7d}/10` : '—'}
            {summary.avgFoodNoisePrior7d !== null && (
              <span className="ml-1.5 text-[10px] font-semibold text-zinc-500">
                prior {summary.avgFoodNoisePrior7d}/10
              </span>
            )}
          </p>
          <p className="text-[10px] text-zinc-500">Lower = quieter cravings</p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
          <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
            Recommended Next Site
          </p>
          <p className="mt-0.5 text-sm font-extrabold text-sky-200">{recommendedSite}</p>
          <p className="text-[10px] text-zinc-500">Rotate to reduce site reactions</p>
        </div>
      </div>

      {summary.topSideEffects.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
            Side effects (14d):
          </span>
          {summary.topSideEffects.map((se) => (
            <span
              key={se.name}
              className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-200"
            >
              {se.name} ×{se.count}
            </span>
          ))}
        </div>
      )}

      {/* Estimated Active Level Curve */}
      {chart && summary.doseCount > 0 && (
        <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950/85 p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Estimated Active Level (28d + 14d projection)
            </span>
            <span className="text-[10px] font-semibold tabular-nums text-sky-300">
              Peak {formatDoseMg(curve.peakLevelMg)}
            </span>
          </div>
          <svg viewBox={`0 0 ${chart.width} ${chart.height}`} className="h-28 w-full overflow-visible">
            <line
              x1="8"
              y1={chart.height - 18}
              x2={chart.width - 8}
              y2={chart.height - 18}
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
                y2={chart.height - 18}
                stroke="#38bdf8"
                strokeOpacity="0.35"
              />
            )}
            <path
              d={`${chart.pastPath} L ${chart.coords[Math.max(0, chart.coords.findIndex((p) => p.projected) - 1)]?.x.toFixed(1) ?? chart.todayPoint?.x.toFixed(1) ?? 0} ${chart.height - 18} L 8 ${chart.height - 18} Z`}
              fill="#0ea5e9"
              fillOpacity="0.12"
            />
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
                key={`dose-${p.date}`}
                cx={p.x}
                cy={p.y}
                r="3.2"
                fill="#0ea5e9"
                stroke="#082f49"
                strokeWidth="1.3"
              />
            ))}
            {chart.todayPoint && (
              <circle
                cx={chart.todayPoint.x}
                cy={chart.todayPoint.y}
                r="4"
                fill="#10b981"
                stroke="#052e16"
                strokeWidth="1.5"
              />
            )}
            <text x="8" y={chart.height - 4} fontSize="8" fill="#71717a">
              {chart.firstLabel}
            </text>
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
          <p className="mt-1 text-[10px] leading-relaxed text-zinc-500">
            Solid = logged dosing history · dashed = projected if you keep the current dose and
            cadence. Half-life estimate ~6 days; individual pharmacokinetics vary.
          </p>
        </div>
      )}

      {/* Log dose form */}
      {showForm ? (
        <form onSubmit={handleSubmit} className="mt-3 space-y-2.5 rounded-xl border border-sky-500/30 bg-zinc-950/80 p-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-sky-300">
              <Plus className="h-3.5 w-3.5" /> Log Dose
            </span>
            {entries.length > 0 && (
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                Date
              </label>
              <input
                type="date"
                value={date}
                max={todayIso}
                onChange={(e) => setDate(e.target.value)}
                className="mt-0.5 min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold text-white focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                Time
              </label>
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="mt-0.5 min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold text-white focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                Medication
              </label>
              <input
                type="text"
                value={medication}
                onChange={(e) => setMedication(e.target.value)}
                placeholder={medicationName}
                className="mt-0.5 min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold text-white placeholder:text-zinc-600 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                Dose (mg)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min={0.1}
                max={100}
                value={doseMg}
                onChange={(e) => setDoseMg(Number(e.target.value) || 0)}
                className="mt-0.5 min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold tabular-nums text-white focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {DOSE_PRESETS.map((mg) => (
              <button
                key={mg}
                type="button"
                onClick={() => {
                  triggerHaptic(6, hapticsEnabled);
                  setDoseMg(mg);
                }}
                className={`rounded-lg border px-2 py-1 text-[10px] font-extrabold tabular-nums transition active:scale-95 ${
                  Math.abs(doseMg - mg) < 0.01
                    ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                }`}
              >
                {mg} mg
              </button>
            ))}
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500">
              Injection Site
            </label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {['Left Abdomen', 'Right Abdomen', 'Left Thigh', 'Right Thigh', 'Left Arm', 'Right Arm'].map(
                (s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      triggerHaptic(6, hapticsEnabled);
                      setSite(s);
                    }}
                    className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition active:scale-95 ${
                      site === s
                        ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {s}
                    {s === recommendedSite && (
                      <span className="ml-1 text-[9px] font-extrabold text-emerald-300">REC</span>
                    )}
                  </button>
                )
              )}
            </div>
          </div>

          <div>
            <span className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500">
              Side Effects (optional)
            </span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {SIDE_EFFECT_OPTIONS.map((se) => {
                const active = sideEffects.includes(se);
                return (
                  <button
                    key={se}
                    type="button"
                    onClick={() => toggleSideEffect(se)}
                    className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition active:scale-95 ${
                      active
                        ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {se}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                Food Noise
              </label>
              <span className="text-[11px] font-extrabold tabular-nums text-sky-300">
                {foodNoise}/10
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={foodNoise}
              onChange={(e) => setFoodNoise(Number(e.target.value) || 1)}
              className="mt-1 w-full accent-sky-500"
            />
            <div className="flex justify-between text-[9px] text-zinc-500">
              <span>1 · quiet</span>
              <span>10 · constant thoughts</span>
            </div>
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (e.g. mild nausea after dinner, appetite very low)"
            className="min-h-[40px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-white placeholder:text-zinc-600 focus:border-sky-500 focus:outline-none"
          />

          <button
            type="submit"
            className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-sky-500 text-xs font-extrabold text-zinc-950 transition active:scale-95"
          >
            <Syringe className="h-3.5 w-3.5" />
            <span>Save Dose Log</span>
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={openForm}
          className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 text-xs font-extrabold text-sky-200 transition active:scale-95"
        >
          <Plus className="h-4 w-4" />
          <span>Log Dose</span>
        </button>
      )}

      {/* Dose history */}
      {sorted.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              <FileText className="h-3 w-3 text-zinc-500" /> Dose History ({sorted.length})
            </span>
            <span className="text-[10px] text-zinc-500">Newest first</span>
          </div>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
            {sorted.map((entry) => {
              const p = entry.payload;
              const se = (p.sideEffects || []).filter((x) => x && x !== 'None');
              return (
                <div
                  key={entry.localId}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/80 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-white">
                        {p.medication} {formatDoseMg(p.doseMg)}
                      </p>
                      <p className="text-[10px] text-zinc-400">
                        {p.date} · {p.time || '—'} · {p.site || 'Site not recorded'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="rounded-md bg-zinc-900 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                        {p.foodNoise > 0 ? `Noise ${p.foodNoise}/10` : 'No noise rating'}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteMedication(entry)}
                        aria-label="Delete dose log"
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {se.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {se.map((s) => (
                        <span
                          key={s}
                          className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-300"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                  {p.notes && (
                    <p className="mt-1 text-[10px] leading-relaxed text-zinc-400">{p.notes}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <p className="mt-2.5 text-[10px] leading-relaxed text-zinc-500">
        Estimates are for personal tracking only and are not medical advice. Confirm dosing,
        titration and side effects with your prescriber.
      </p>
    </section>
  );
};
