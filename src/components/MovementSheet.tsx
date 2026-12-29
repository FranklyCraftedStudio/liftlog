import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Dumbbell,
  ExternalLink,
  Flame,
  Footprints,
  Info,
  RefreshCw,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACTIVITY_BURN_KINDS,
  ACTIVITY_INTENSITIES,
  calculateStepCalories,
  estimateActivityCalories,
  getTodayISO,
} from '../config';
import type {
  ActivityBurnEntry,
  ActivityBurnKind,
  ActivityBurnPayload,
  ActivityIntensity,
} from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { triggerHaptic } from '../utils/feedback';
import { isNativeAndroidApp, type HealthStatusResult } from '../utils/nativeBridge';
import { NumberStepper } from './NumberStepper';

interface MovementSheetProps {
  open: boolean;
  initialSection: 'steps' | 'workout';
  targetDate?: string;
  currentWeightLb: number;
  todaySteps: number;
  todayActivities: ActivityBurnEntry[];
  hapticsEnabled: boolean;
  healthStatus?: HealthStatusResult | null;
  stepSource?: string | null;
  onClose: () => void;
  onSaveSteps: (steps: number, caloriesBurned: number) => void;
  onSyncNativeSteps?: (targetDate?: string) => void;
  onConnectSamsungHealth?: () => void;
  onOpenHealthConnectSettings?: () => void;
  onOpenSamsungHealth?: () => void;
  onLogActivityBurn: (payload: ActivityBurnPayload) => void;
  onDeleteActivityBurn: (localId: string) => void;
}

const DURATION_PRESETS = [20, 30, 45, 60, 75] as const;

export const MovementSheet: React.FC<MovementSheetProps> = ({
  open,
  initialSection,
  targetDate,
  currentWeightLb,
  todaySteps,
  todayActivities,
  hapticsEnabled,
  healthStatus = null,
  stepSource = null,
  onClose,
  onSaveSteps,
  onSyncNativeSteps,
  onConnectSamsungHealth,
  onOpenHealthConnectSettings,
  onOpenSamsungHealth,
  onLogActivityBurn,
  onDeleteActivityBurn,
}) => {
  const [section, setSection] = useState<'steps' | 'workout'>(initialSection);
  const [stepsDraft, setStepsDraft] = useState<number>(todaySteps);

  // Explicit duration-based workout burn form
  const [activity, setActivity] = useState<ActivityBurnKind>('Weightlifting');
  const [durationMinutes, setDurationMinutes] = useState<number>(45);
  const [intensity, setIntensity] = useState<ActivityIntensity>('Moderate');
  const [customCalories, setCustomCalories] = useState<number>(() =>
    estimateActivityCalories('Weightlifting', 45, 'Moderate', currentWeightLb)
  );
  const [caloriesEdited, setCaloriesEdited] = useState<boolean>(false);
  const [countInBudget, setCountInBudget] = useState<boolean>(true);
  const [notes, setNotes] = useState<string>('');

  useModalBackHandler(open, onClose);

  useEffect(() => {
    if (open) {
      setSection(initialSection);
      setStepsDraft(todaySteps);
      setCaloriesEdited(false);
    }
  }, [open, initialSection, todaySteps]);

  useEffect(() => {
    if (!caloriesEdited) {
      setCustomCalories(
        estimateActivityCalories(activity, durationMinutes, intensity, currentWeightLb)
      );
    }
  }, [activity, durationMinutes, intensity, currentWeightLb, caloriesEdited]);

  if (!open) return null;

  const isPastDay = Boolean(targetDate && targetDate !== getTodayISO());
  const estimatedStepBurn = calculateStepCalories(stepsDraft, currentWeightLb);

  const handleSaveStepsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSteps(Math.max(0, Math.round(stepsDraft)), estimatedStepBurn);
    onClose();
  };

  const handleLogWorkoutSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const payload: ActivityBurnPayload = {
      type: 'activity',
      date: targetDate || getTodayISO(),
      activity,
      durationMinutes: Math.max(1, Math.round(durationMinutes)),
      intensity,
      caloriesBurned: Math.max(0, Math.round(customCalories)),
      weightUsed: currentWeightLb,
      countInBudget,
      source: 'manual',
      notes: notes.trim(),
    };
    onLogActivityBurn(payload);
    setNotes('');
    setCaloriesEdited(false);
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
        aria-label="Movement & Calorie Burn"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        <div className="shrink-0 border-b border-zinc-800/80 px-4 pb-3 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-zinc-700 sm:hidden" />
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-extrabold tracking-tight text-white">
                  Movement &amp; Burn
                </h2>
                {isPastDay && targetDate && (
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    {targetDate}
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                Daily steps + explicit workout burn ({Math.round(currentWeightLb)} lb basis)
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Movement Sheet"
              className="flex h-[44px] w-[44px] items-center justify-center rounded-xl bg-zinc-800/80 text-zinc-300 transition active:scale-95"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => setSection('steps')}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
                section === 'steps'
                  ? 'bg-emerald-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Footprints className="h-4 w-4" />
              <span>Daily Steps</span>
            </button>
            <button
              type="button"
              onClick={() => setSection('workout')}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition ${
                section === 'workout'
                  ? 'bg-emerald-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Dumbbell className="h-4 w-4" />
              <span>Workout Burn</span>
            </button>
          </div>
        </div>

        <div className="app-scroll flex-1 px-4 py-4">
          {section === 'steps' ? (
            <form noValidate onSubmit={handleSaveStepsSubmit} className="space-y-4">
              <div className="rounded-2xl border border-emerald-500/25 bg-zinc-950/85 p-4 text-center">
                <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Estimated Movement Burn
                </p>
                <p className="mt-1 text-4xl font-black tabular-nums text-emerald-400">
                  +{estimatedStepBurn}{' '}
                  <span className="text-base font-bold text-zinc-400">kcal</span>
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Calculated from {stepsDraft.toLocaleString()} steps at {currentWeightLb} lb
                </p>
              </div>

              <NumberStepper
                label={isPastDay && targetDate ? `Steps (${targetDate})` : "Today's Steps"}
                unit="steps"
                value={stepsDraft}
                step={500}
                min={0}
                max={60000}
                hapticsEnabled={hapticsEnabled}
                onChange={setStepsDraft}
              />

              <div className="grid grid-cols-4 gap-1.5">
                {[3000, 6000, 8000, 10000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      triggerHaptic(10, hapticsEnabled);
                      setStepsDraft(preset);
                    }}
                    className="min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 text-xs font-bold tabular-nums text-zinc-300 transition active:scale-95"
                  >
                    {(preset / 1000).toFixed(0)}k
                  </button>
                ))}
              </div>

              {isNativeAndroidApp() ? (
                <div className="space-y-2.5 rounded-2xl border border-zinc-800 bg-zinc-950/75 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {healthStatus?.healthPermissionGranted ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <Info className="h-4 w-4 shrink-0 text-sky-400" />
                      )}
                      <span className="text-xs font-extrabold text-white">
                        {healthStatus?.healthPermissionGranted
                          ? stepSource === 'samsung_health'
                            ? 'Samsung Health Connected'
                            : 'Health Connect Connected'
                          : 'Sync with Samsung Health'}
                      </span>
                    </div>
                    {healthStatus?.healthPermissionGranted && (
                      <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        {stepSource === 'samsung_health'
                          ? 'Phone + Watch'
                          : stepSource === 'health_connect'
                            ? 'Health Connect'
                            : 'Active'}
                      </span>
                    )}
                  </div>

                  {healthStatus?.healthPermissionGranted ? (
                    <p className="text-[11px] leading-relaxed text-zinc-400">
                      {stepSource === 'samsung_health' || stepSource === 'health_connect'
                        ? 'Pulls full-day steps (including morning & Galaxy Watch steps) automatically via Health Connect.'
                        : 'Health Connect is allowed! If steps still show 0, open Samsung Health → ⋮ → Settings → Health Connect and toggle Steps ON.'}
                    </p>
                  ) : (
                    <p className="text-[11px] leading-relaxed text-zinc-400">
                      <strong>1.</strong> In Samsung Health → ⋮ → Settings → Health Connect, allow{' '}
                      <strong>Steps</strong>. <strong>2.</strong> Tap{' '}
                      <strong>Connect Samsung Health</strong> below to sync today &amp; past 7 days
                      automatically.
                    </p>
                  )}

                  {healthStatus?.healthPermissionGranted ? (
                    onSyncNativeSteps && (
                      <button
                        type="button"
                        onClick={() => onSyncNativeSteps(targetDate)}
                        className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-xs font-extrabold text-emerald-200 transition active:scale-95"
                      >
                        <RefreshCw className="h-4 w-4" />
                        <span>
                          {isPastDay && targetDate
                            ? `Sync Samsung Health (${targetDate})`
                            : 'Sync Samsung Health Steps'}
                        </span>
                      </button>
                    )
                  ) : (
                    onConnectSamsungHealth && (
                      <button
                        type="button"
                        onClick={onConnectSamsungHealth}
                        className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500/20 border border-emerald-500/50 px-4 text-xs font-extrabold text-emerald-200 transition active:scale-95"
                      >
                        <RefreshCw className="h-4 w-4" />
                        <span>Connect Samsung Health</span>
                      </button>
                    )
                  )}

                  <div className="grid grid-cols-2 gap-1.5">
                    {onOpenSamsungHealth && (
                      <button
                        type="button"
                        onClick={onOpenSamsungHealth}
                        className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2 text-[11px] font-bold text-zinc-300 transition active:scale-95"
                      >
                        <ExternalLink className="h-3 w-3 text-sky-400" />
                        <span>Samsung Health</span>
                      </button>
                    )}
                    {onOpenHealthConnectSettings && (
                      <button
                        type="button"
                        onClick={onOpenHealthConnectSettings}
                        className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2 text-[11px] font-bold text-zinc-300 transition active:scale-95"
                      >
                        <Settings2 className="h-3 w-3 text-zinc-400" />
                        <span>Permissions</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 text-[11px] leading-relaxed text-zinc-400">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                  <span>
                    Chrome PWAs cannot read Samsung Health or Health Connect directly. Install the
                    updated LiftLog Android APK to sync phone + Galaxy Watch steps automatically.
                  </span>
                </div>
              )}

              <button
                type="submit"
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition active:scale-[0.98]"
              >
                <Check className="h-5 w-5" strokeWidth={3} />
                <span>{isPastDay ? 'Save Steps' : "Save Today's Steps"}</span>
              </button>
            </form>
          ) : (
            <form noValidate onSubmit={handleLogWorkoutSubmit} className="space-y-4">
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200/90">
                Normal lifting sets on the <strong>Workouts</strong> tab do{' '}
                <strong>not</strong> auto-add calories. Only workouts you explicitly mark here (or
                push via your Gemini AI brain) count toward your calorie budget.
              </div>

              {/* Workout Type */}
              <div>
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Workout Type
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {ACTIVITY_BURN_KINDS.map((kind) => {
                    const active = activity === kind;
                    return (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => {
                          triggerHaptic(8, hapticsEnabled);
                          setActivity(kind);
                          setCaloriesEdited(false);
                        }}
                        className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold transition active:scale-95 ${
                          active
                            ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                            : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                        }`}
                      >
                        {kind}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Duration */}
              <div className="space-y-2">
                <NumberStepper
                  label="Duration"
                  unit="minutes"
                  value={durationMinutes}
                  step={5}
                  min={5}
                  max={300}
                  hapticsEnabled={hapticsEnabled}
                  onChange={(v) => {
                    setDurationMinutes(v);
                    setCaloriesEdited(false);
                  }}
                />
                <div className="grid grid-cols-5 gap-1.5">
                  {DURATION_PRESETS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        triggerHaptic(8, hapticsEnabled);
                        setDurationMinutes(m);
                        setCaloriesEdited(false);
                      }}
                      className={`min-h-[38px] rounded-lg border text-xs font-bold tabular-nums ${
                        durationMinutes === m
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>

              {/* Intensity */}
              <div>
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Intensity
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {ACTIVITY_INTENSITIES.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => {
                        triggerHaptic(8, hapticsEnabled);
                        setIntensity(lvl);
                        setCaloriesEdited(false);
                      }}
                      className={`min-h-[44px] rounded-xl border text-xs font-bold transition active:scale-95 ${
                        intensity === lvl
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>

              {/* Editable Estimated Burn */}
              <div className="rounded-xl border border-emerald-500/30 bg-zinc-950 p-3">
                <label
                  htmlFor="burn-kcal-input"
                  className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400"
                >
                  <Flame className="h-3.5 w-3.5" />
                  <span>Estimated Calories Burned (Editable)</span>
                </label>
                <div className="mt-1 flex items-baseline gap-2">
                  <input
                    id="burn-kcal-input"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min={0}
                    max={4000}
                    value={customCalories}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      setCaloriesEdited(true);
                      setCustomCalories(Math.max(0, Number(e.target.value) || 0));
                    }}
                    className="w-28 bg-transparent text-3xl font-black tabular-nums text-white outline-none"
                  />
                  <span className="text-sm font-bold text-zinc-400">kcal</span>
                </div>
              </div>

              {/* Explicit Budget Opt-In Toggle */}
              <button
                type="button"
                onClick={() => setCountInBudget((v) => !v)}
                className="flex min-h-[48px] w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/90 px-3.5 text-left"
              >
                <span className="text-xs font-bold text-zinc-200">
                  Add to today&apos;s calorie budget
                </span>
                <span
                  className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition ${
                    countInBudget ? 'bg-emerald-500' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`h-5 w-5 rounded-full bg-white transition-transform ${
                      countInBudget ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>

              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note (e.g. Upper body push/pull)"
                className="min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
              />

              <button
                type="submit"
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition active:scale-[0.98]"
              >
                <Check className="h-5 w-5" strokeWidth={3} />
                <span>Log Workout Burn (+{customCalories} kcal)</span>
              </button>

              {/* Existing today burn workouts */}
              {todayActivities.length > 0 && (
                <div className="space-y-2 border-t border-zinc-800 pt-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Logged Burn Workouts Today
                  </p>
                  {todayActivities.map((act) => (
                    <div
                      key={act.localId}
                      className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-bold text-white">
                          {act.payload.activity} · {act.payload.durationMinutes} min
                        </p>
                        <p className="text-zinc-400">
                          +{act.payload.caloriesBurned} kcal{' '}
                          {act.payload.countInBudget ? '(in budget)' : '(tracked only)'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteActivityBurn(act.localId)}
                        aria-label="Remove workout burn"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
