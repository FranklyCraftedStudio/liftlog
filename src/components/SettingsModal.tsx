import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Download,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Link2,
  RotateCcw,
  Smartphone,
  Syringe,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  DEFAULT_API_URL,
  DEFAULT_BODY_WEIGHT_LB,
  DEFAULT_FIBER_TARGET_G,
  DEFAULT_MEDICATION_CADENCE_DAYS,
  DEFAULT_MEDICATION_NAME,
  DEFAULT_SODIUM_LIMIT_MG,
  DEFAULT_WATER_TARGET_OZ,
  REST_PRESETS,
} from '../config';
import type { AppSettings } from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { clearAllCardOrders } from '../utils/cardOrder';
import { shiftIsoDate, toLocalISO } from '../utils/date';
import { playRestCompleteCue, triggerHaptic, unlockAudio } from '../utils/feedback';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  pendingCount: number;
  lastSyncAt: string | null;
  savedMealsCount: number;
  customBarcodesCount: number;
  sheetSchemaVersion: number | null;
  isSyncing: boolean;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
  onTestSheetUrl: (candidateUrl: string, candidateSecret?: string) => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  pendingCount,
  lastSyncAt,
  savedMealsCount,
  customBarcodesCount,
  sheetSchemaVersion,
  isSyncing,
  onClose,
  onSave,
  onTestSheetUrl,
  onExportBackup,
  onImportBackup,
}) => {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [apiUrl, setApiUrl] = useState(settings.apiUrl);
  const [apiSecret, setApiSecret] = useState(settings.apiSecret ?? '');
  const [showApiSecret, setShowApiSecret] = useState(false);
  const [geminiApiKey, setGeminiApiKey] = useState(settings.geminiApiKey);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [usdaApiKey, setUsdaApiKey] = useState(settings.usdaApiKey ?? '');
  const [showUsdaKey, setShowUsdaKey] = useState(false);
  const [calorieTarget, setCalorieTarget] = useState(settings.calorieTarget);
  const [proteinTarget, setProteinTarget] = useState(settings.proteinTarget);
  const [defaultBodyWeightLb, setDefaultBodyWeightLb] = useState(
    settings.defaultBodyWeightLb ?? DEFAULT_BODY_WEIGHT_LB
  );
  const [defaultRestSeconds, setDefaultRestSeconds] = useState(settings.defaultRestSeconds);
  const [soundEnabled, setSoundEnabled] = useState(settings.soundEnabled);
  const [hapticsEnabled, setHapticsEnabled] = useState(settings.hapticsEnabled);
  const [showMedicationTracking, setShowMedicationTracking] = useState(
    Boolean(settings.showMedicationTracking)
  );
  const [waterTargetOz, setWaterTargetOz] = useState(
    settings.waterTargetOz ?? DEFAULT_WATER_TARGET_OZ
  );
  const [fiberTargetG, setFiberTargetG] = useState(
    settings.fiberTargetG ?? DEFAULT_FIBER_TARGET_G
  );
  const [sodiumLimitMg, setSodiumLimitMg] = useState(
    settings.sodiumLimitMg ?? DEFAULT_SODIUM_LIMIT_MG
  );
  const [medicationName, setMedicationName] = useState(
    settings.medicationName ?? DEFAULT_MEDICATION_NAME
  );
  const [medicationCadenceDays, setMedicationCadenceDays] = useState(
    settings.medicationCadenceDays ?? DEFAULT_MEDICATION_CADENCE_DAYS
  );
  const [streakCarryoverDays, setStreakCarryoverDays] = useState(
    settings.streakCarryoverDays ?? 0
  );
  const [layoutResetDone, setLayoutResetDone] = useState(false);

  useModalBackHandler(open, onClose);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (justOpened) {
      setApiUrl(settings.apiUrl);
      setApiSecret(settings.apiSecret ?? '');
      setGeminiApiKey(settings.geminiApiKey);
      setUsdaApiKey(settings.usdaApiKey ?? '');
      setCalorieTarget(settings.calorieTarget);
      setProteinTarget(settings.proteinTarget);
      setDefaultBodyWeightLb(settings.defaultBodyWeightLb ?? DEFAULT_BODY_WEIGHT_LB);
      setDefaultRestSeconds(settings.defaultRestSeconds);
      setSoundEnabled(settings.soundEnabled);
      setHapticsEnabled(settings.hapticsEnabled);
      setShowMedicationTracking(Boolean(settings.showMedicationTracking));
      setWaterTargetOz(settings.waterTargetOz ?? DEFAULT_WATER_TARGET_OZ);
      setFiberTargetG(settings.fiberTargetG ?? DEFAULT_FIBER_TARGET_G);
      setSodiumLimitMg(settings.sodiumLimitMg ?? DEFAULT_SODIUM_LIMIT_MG);
      setMedicationName(settings.medicationName ?? DEFAULT_MEDICATION_NAME);
      setMedicationCadenceDays(settings.medicationCadenceDays ?? DEFAULT_MEDICATION_CADENCE_DAYS);
      setStreakCarryoverDays(settings.streakCarryoverDays ?? 0);
      setLayoutResetDone(false);
    }
  }, [open, settings]);

  if (!open) return null;

  const isMock = apiUrl.trim() === '';

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const safeCarryover = Math.max(0, Math.min(10000, Math.round(streakCarryoverDays || 0)));
    const carryoverEndDate =
      safeCarryover > 0
        ? settings.streakCarryoverEndDate ?? shiftIsoDate(toLocalISO(new Date()), -1)
        : undefined;
    onSave({
      apiUrl: apiUrl.trim(),
      apiSecret: apiSecret.trim(),
      geminiApiKey: geminiApiKey.trim(),
      usdaApiKey: usdaApiKey.trim(),
      calorieTarget: Math.max(500, Math.min(10000, Math.round(calorieTarget || 2200))),
      proteinTarget: Math.max(20, Math.min(600, Math.round(proteinTarget || 150))),
      defaultBodyWeightLb:
        defaultBodyWeightLb > 0
          ? Math.round(Math.max(65, Math.min(495, defaultBodyWeightLb)) * 10) / 10
          : DEFAULT_BODY_WEIGHT_LB,
      defaultRestSeconds,
      soundEnabled,
      hapticsEnabled,
      showMedicationTracking,
      waterTargetOz:
        waterTargetOz > 0
          ? Math.max(16, Math.min(400, Math.round(waterTargetOz)))
          : DEFAULT_WATER_TARGET_OZ,
      fiberTargetG:
        fiberTargetG > 0
          ? Math.max(5, Math.min(120, Math.round(fiberTargetG)))
          : DEFAULT_FIBER_TARGET_G,
      sodiumLimitMg:
        sodiumLimitMg > 0
          ? Math.max(500, Math.min(8000, Math.round(sodiumLimitMg)))
          : DEFAULT_SODIUM_LIMIT_MG,
      medicationName: medicationName.trim() || DEFAULT_MEDICATION_NAME,
      medicationCadenceDays:
        medicationCadenceDays > 0
          ? Math.max(1, Math.min(30, Math.round(medicationCadenceDays)))
          : DEFAULT_MEDICATION_CADENCE_DAYS,
      fitnessGoal: settings.fitnessGoal,
      onboardingCompleted: true,
      streakCarryoverDays: safeCarryover,
      streakCarryoverEndDate: carryoverEndDate,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="LiftLog Settings"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        <div className="shrink-0 border-b border-zinc-800/80 px-4 pb-3 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-zinc-700 sm:hidden" />
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-extrabold tracking-tight text-white">Settings</h2>
              <p className="text-xs text-zinc-400">
                Google Sheets sync, Nutrition AI &amp; rest timer
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Settings"
              className="flex h-[44px] w-[44px] items-center justify-center rounded-xl bg-zinc-800/80 text-zinc-300 transition hover:text-white active:scale-95"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form noValidate onSubmit={handleSave} className="app-scroll flex-1 space-y-5 px-4 py-4">
          {/* Google Apps Script Endpoint */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="api-url-input"
                className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
              >
                <Link2 className="h-3.5 w-3.5 text-emerald-400" />
                <span>Apps Script Web App URL</span>
              </label>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  isMock
                    ? 'bg-zinc-800 text-zinc-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {isMock ? 'Local Mode' : 'Live Sync'}
              </span>
            </div>

            <div className="flex gap-2">
              <input
                id="api-url-input"
                type="url"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 text-sm text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
              />
              {apiUrl ? (
                <button
                  type="button"
                  onClick={() => setApiUrl('')}
                  className="min-h-[48px] shrink-0 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-bold text-zinc-200 transition active:scale-95"
                >
                  Clear
                </button>
              ) : DEFAULT_API_URL ? (
                <button
                  type="button"
                  onClick={() => setApiUrl(DEFAULT_API_URL)}
                  className="min-h-[48px] shrink-0 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-300 transition active:scale-95"
                >
                  Default
                </button>
              ) : null}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
              Stored privately in your phone&apos;s local storage. Leave empty for Local Mode.
            </p>
            {apiUrl.trim() && (
              <div className="mt-2 space-y-2">
                {sheetSchemaVersion !== null && sheetSchemaVersion < 4 && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
                    <strong>Older Apps Script deployment detected (v{sheetSchemaVersion}):</strong>{' '}
                    Update to the latest <code>Code.gs</code> (v4) for faster sync, medication
                    tracking, and fiber/sodium columns. In Google Sheets →{' '}
                    <strong>Extensions &gt; Apps Script</strong>, paste the latest{' '}
                    <code>Code.gs</code>, then click{' '}
                    <strong>Deploy &gt; Manage deployments &gt; Edit (pencil) &gt; Version: New version &gt; Deploy</strong>.
                  </div>
                )}
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => onTestSheetUrl(apiUrl.trim(), apiSecret.trim())}
                  className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-extrabold text-emerald-300 transition active:scale-95 disabled:opacity-50"
                >
                  <span>
                    {isSyncing
                      ? 'Connecting & Syncing Sheet...'
                      : 'Test Connection & Sync Sheet'}
                  </span>
                </button>

                {/* Optional Shared API Secret */}
                <div className="pt-1">
                  <label
                    htmlFor="api-secret-input"
                    className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
                  >
                    Optional Sheet API Secret (LIFTLOG_API_SECRET)
                  </label>
                  <div className="relative">
                    <input
                      id="api-secret-input"
                      type={showApiSecret ? 'text' : 'password'}
                      autoComplete="off"
                      value={apiSecret}
                      onChange={(e) => setApiSecret(e.target.value)}
                      placeholder="Leave blank unless set in Script Properties"
                      className="min-h-[42px] w-full rounded-xl border border-zinc-800 bg-zinc-950 pl-3 pr-10 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiSecret((v) => !v)}
                      aria-label={showApiSecret ? 'Hide API secret' : 'Show API secret'}
                      className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 hover:text-white"
                    >
                      {showApiSecret ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Gemini API Key for Food Photo & Meal Description AI */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="gemini-key-input"
                className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
              >
                <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
                <span>Gemini API Key (Food Photo &amp; Text AI)</span>
              </label>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-emerald-400 underline underline-offset-2"
              >
                Get Free Key
              </a>
            </div>

            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <input
                  id="gemini-key-input"
                  type={showGeminiKey ? 'text' : 'password'}
                  autoComplete="off"
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  placeholder="AIza..."
                  className="min-h-[48px] w-full rounded-xl border border-zinc-700 bg-zinc-950 pl-3.5 pr-11 text-sm text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowGeminiKey((v) => !v)}
                  aria-label={showGeminiKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 hover:text-white"
                >
                  {showGeminiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {geminiApiKey && (
                <button
                  type="button"
                  onClick={() => setGeminiApiKey('')}
                  className="min-h-[48px] shrink-0 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-bold text-zinc-200 transition active:scale-95"
                >
                  Clear
                </button>
              )}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
              Stays on your device only. Powers Photo AI &amp; Describe Meal (Barcode scanning is
              always free without a key).
            </p>
          </div>

          {/* Optional USDA FoodData Central API Key */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="usda-key-input"
                className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
              >
                <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
                <span>USDA FoodData Central Key (Optional)</span>
              </label>
              <a
                href="https://fdc.nal.usda.gov/api-key-signup.html"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-emerald-400 underline underline-offset-2"
              >
                Get Free Key
              </a>
            </div>

            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <input
                  id="usda-key-input"
                  type={showUsdaKey ? 'text' : 'password'}
                  autoComplete="off"
                  value={usdaApiKey}
                  onChange={(e) => setUsdaApiKey(e.target.value)}
                  placeholder="Uses built-in DEMO_KEY when blank"
                  className="min-h-[48px] w-full rounded-xl border border-zinc-700 bg-zinc-950 pl-3.5 pr-11 text-sm text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowUsdaKey((v) => !v)}
                  aria-label={showUsdaKey ? 'Hide USDA key' : 'Show USDA key'}
                  className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 hover:text-white"
                >
                  {showUsdaKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {usdaApiKey && (
                <button
                  type="button"
                  onClick={() => setUsdaApiKey('')}
                  className="min-h-[48px] shrink-0 rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-bold text-zinc-200 transition active:scale-95"
                >
                  Clear
                </button>
              )}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
              Works out of the box without a key (plus local barcode caching). Add a free USDA key
              for 1,000 US barcode lookups/hr.
            </p>
          </div>

          {/* Daily Nutrition Targets + Fallback Body Weight */}
          <div>
            <span className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <Flame className="h-3.5 w-3.5 text-emerald-400" />
              <span>Daily Targets &amp; Body Weight Basis</span>
            </span>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
                <label
                  htmlFor="cal-target"
                  className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400"
                >
                  Calories
                </label>
                <input
                  id="cal-target"
                  type="number"
                  inputMode="numeric"
                  min={500}
                  max={8000}
                  step="any"
                  value={calorieTarget}
                  onChange={(e) => setCalorieTarget(Number(e.target.value) || 0)}
                  className="mt-0.5 w-full bg-transparent text-lg font-extrabold tabular-nums text-white outline-none"
                />
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
                <label
                  htmlFor="pro-target"
                  className="block text-[10px] font-bold uppercase tracking-wider text-emerald-400"
                >
                  Protein (g)
                </label>
                <input
                  id="pro-target"
                  type="number"
                  inputMode="numeric"
                  min={20}
                  max={500}
                  step="any"
                  value={proteinTarget}
                  onChange={(e) => setProteinTarget(Number(e.target.value) || 0)}
                  className="mt-0.5 w-full bg-transparent text-lg font-extrabold tabular-nums text-emerald-300 outline-none"
                />
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
                <label
                  htmlFor="wt-basis"
                  className="block text-[10px] font-bold uppercase tracking-wider text-sky-400"
                >
                  Base Wt (lb)
                </label>
                <input
                  id="wt-basis"
                  type="number"
                  inputMode="decimal"
                  min={65}
                  max={499}
                  step="any"
                  value={defaultBodyWeightLb}
                  onChange={(e) => setDefaultBodyWeightLb(Number(e.target.value) || 0)}
                  className="mt-0.5 w-full bg-transparent text-lg font-extrabold tabular-nums text-sky-300 outline-none"
                />
              </div>
            </div>

            <div className="mt-2 grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
                <label
                  htmlFor="water-target"
                  className="block text-[10px] font-bold uppercase tracking-wider text-sky-400"
                >
                  Water (oz)
                </label>
                <input
                  id="water-target"
                  type="number"
                  inputMode="numeric"
                  min={16}
                  max={400}
                  step="any"
                  value={waterTargetOz}
                  onChange={(e) => setWaterTargetOz(Number(e.target.value) || 0)}
                  className="mt-0.5 w-full bg-transparent text-base font-extrabold tabular-nums text-sky-300 outline-none"
                />
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
                <label
                  htmlFor="fiber-target"
                  className="block text-[10px] font-bold uppercase tracking-wider text-lime-400"
                >
                  Fiber (g)
                </label>
                <input
                  id="fiber-target"
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={120}
                  step="any"
                  value={fiberTargetG}
                  onChange={(e) => setFiberTargetG(Number(e.target.value) || 0)}
                  className="mt-0.5 w-full bg-transparent text-base font-extrabold tabular-nums text-lime-300 outline-none"
                />
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
                <label
                  htmlFor="sodium-target"
                  className="block text-[10px] font-bold uppercase tracking-wider text-rose-300"
                >
                  Sodium (mg)
                </label>
                <input
                  id="sodium-target"
                  type="number"
                  inputMode="numeric"
                  min={500}
                  max={8000}
                  step="50"
                  value={sodiumLimitMg}
                  onChange={(e) => setSodiumLimitMg(Number(e.target.value) || 0)}
                  className="mt-0.5 w-full bg-transparent text-base font-extrabold tabular-nums text-rose-200 outline-none"
                />
              </div>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
              Hydration &amp; fiber/sodium totals use these daily targets. Fiber and sodium are
              logged per meal (optional fields in the manual meal form).
            </p>
          </div>

          {/* Default Rest Timer */}
          <div>
            <span className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Default Rest Timer
            </span>
            <div className="grid grid-cols-4 gap-2">
              {REST_PRESETS.map((preset) => {
                const active = defaultRestSeconds === preset.seconds;
                return (
                  <button
                    key={preset.seconds}
                    type="button"
                    onClick={() => {
                      triggerHaptic(10, hapticsEnabled);
                      setDefaultRestSeconds(preset.seconds);
                    }}
                    className={`min-h-[46px] rounded-xl border text-sm font-bold transition active:scale-95 ${
                      active
                        ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Audio & Haptic Cues */}
          <div className="space-y-2.5">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Feedback Cues
            </span>

            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              className="flex min-h-[50px] w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 text-left"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-zinc-100">
                <Volume2 className="h-4 w-4 text-emerald-400" />
                <span>Rest Timer Chime</span>
              </span>
              <span
                className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition ${
                  soundEnabled ? 'bg-emerald-500' : 'bg-zinc-700'
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                    soundEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setHapticsEnabled((prev) => !prev)}
              className="flex min-h-[50px] w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 text-left"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-zinc-100">
                <Smartphone className="h-4 w-4 text-emerald-400" />
                <span>Haptic Vibration</span>
              </span>
              <span
                className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition ${
                  hapticsEnabled ? 'bg-emerald-500' : 'bg-zinc-700'
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                    hapticsEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowMedicationTracking((prev) => !prev)}
              className="flex min-h-[50px] w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 text-left"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-zinc-100">
                <Syringe className="h-4 w-4 text-sky-400" />
                <span>Show GLP-1 / Medication Stats</span>
              </span>
              <span
                className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition ${
                  showMedicationTracking ? 'bg-emerald-500' : 'bg-zinc-700'
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                    showMedicationTracking ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>

            {showMedicationTracking && (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
                <div>
                  <label
                    htmlFor="med-name"
                    className="block text-[10px] font-bold uppercase tracking-wider text-sky-400"
                  >
                    Medication Name
                  </label>
                  <input
                    id="med-name"
                    type="text"
                    value={medicationName}
                    onChange={(e) => setMedicationName(e.target.value)}
                    placeholder={DEFAULT_MEDICATION_NAME}
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold text-white placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="med-cadence"
                    className="block text-[10px] font-bold uppercase tracking-wider text-sky-400"
                  >
                    Dose Interval (days)
                  </label>
                  <input
                    id="med-cadence"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={30}
                    step={1}
                    value={medicationCadenceDays === 0 ? '' : medicationCadenceDays}
                    onChange={(e) => setMedicationCadenceDays(Number(e.target.value) || 0)}
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold tabular-nums text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Optional Streak Carryover & Reset Card Layout */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
                <label
                  htmlFor="streak-carryover"
                  className="block text-[10px] font-bold uppercase tracking-wider text-orange-300"
                >
                  Prior Streak Days
                </label>
                <input
                  id="streak-carryover"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={10000}
                  step={1}
                  placeholder="0"
                  value={streakCarryoverDays === 0 ? '' : streakCarryoverDays}
                  onChange={(e) => setStreakCarryoverDays(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-bold tabular-nums text-white placeholder:text-zinc-500 focus:border-orange-500 focus:outline-none"
                />
                <p className="mt-1 text-[10px] text-zinc-500">
                  Carry over a streak from another app
                </p>
              </div>
              <div className="flex flex-col justify-between rounded-xl border border-zinc-800 bg-zinc-950/80 p-2.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Card Order
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(8, hapticsEnabled);
                    clearAllCardOrders();
                    setLayoutResetDone(true);
                  }}
                  className="mt-1 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-bold text-zinc-200 transition hover:bg-zinc-800 active:scale-95"
                >
                  {layoutResetDone ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Reset!</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="h-3.5 w-3.5 text-zinc-400" />
                      <span>Reset Layout</span>
                    </>
                  )}
                </button>
                <p className="mt-1 text-[10px] text-zinc-500">
                  Restore default card order
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                unlockAudio();
                playRestCompleteCue(soundEnabled, hapticsEnabled);
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-800/60 text-xs font-bold text-zinc-200 transition hover:bg-zinc-800 active:scale-95"
            >
              <Bell className="h-3.5 w-3.5 text-emerald-400" />
              <span>Test Timer Chime &amp; Vibration</span>
            </button>
          </div>

          {/* Full App Backup & Restore */}
          <div className="space-y-2.5 rounded-xl border border-zinc-800/90 bg-zinc-950/70 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Full App Backup &amp; Restore
              </span>
              <span className="text-[11px] font-bold tabular-nums text-emerald-300">
                {savedMealsCount} meals · {customBarcodesCount} codes
              </span>
            </div>
            <p className="text-xs leading-relaxed text-zinc-500">
              {isMock
                ? 'Export a full JSON backup of all workouts, meals, weight, steps, burns, Quick Meals, and custom barcodes.'
                : 'Cloud-synced with Google Sheets — or export/import a full JSON backup of all logs, Quick Meals, and custom barcodes anytime.'}
            </p>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onImportBackup(file);
                }
                e.target.value = '';
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onExportBackup}
                className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 text-xs font-bold text-zinc-100 transition hover:bg-zinc-700 active:scale-95"
              >
                <Download className="h-3.5 w-3.5 text-emerald-400" />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 text-xs font-bold text-zinc-100 transition hover:bg-zinc-700 active:scale-95"
              >
                <Upload className="h-3.5 w-3.5 text-sky-400" />
                <span>Import JSON</span>
              </button>
            </div>
          </div>

          {/* Sync Status Info */}
          <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5 text-xs text-zinc-400">
            <div className="flex justify-between py-0.5">
              <span>Offline Pending Items</span>
              <span className="font-semibold text-zinc-200">{pendingCount}</span>
            </div>
            <div className="flex justify-between py-0.5">
              <span>Last Queue Sync</span>
              <span className="font-semibold text-zinc-200">
                {lastSyncAt
                  ? new Date(lastSyncAt).toLocaleTimeString(undefined, {
                      hour: 'numeric',
                      minute: '2-digit',
                    })
                  : 'Not synced yet'}
              </span>
            </div>
          </div>

          {/* Save Button */}
          <button
            type="submit"
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98]"
          >
            <Check className="h-5 w-5" strokeWidth={3} />
            <span>Save Settings</span>
          </button>
        </form>
      </div>
    </div>
  );
};
