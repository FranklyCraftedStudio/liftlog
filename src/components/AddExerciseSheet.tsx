import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Calendar,
  Check,
  CheckCheck,
  Disc,
  History,
  ListPlus,
  Search,
  X,
  Zap,
} from 'lucide-react';
import {
  getMuscleBadgeStyle,
  getTodayISO,
  inferMuscleGroup,
  MUSCLE_GROUPS,
  RIR_OPTIONS,
} from '../config';
import type {
  ExercisePreference,
  LogSetPayload,
  QueueItem,
  SessionLogEntry,
  WeightUnit,
} from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { round1 } from '../utils/date';
import { triggerHaptic } from '../utils/feedback';
import {
  buildLatestExerciseTargets,
  evaluateExercisePr,
  formatWeightDelta,
  kgToLb,
  lbToKg,
  normalizeExerciseKey,
  type ExercisePrRecord,
} from '../utils/pr';
import { NumberStepper } from './NumberStepper';

export type AddExerciseMode = 'queue' | 'instant';

interface AddExerciseSheetProps {
  open: boolean;
  initialMode?: AddExerciseMode;
  exercises: string[];
  sessionLog?: SessionLogEntry[];
  prRecordsByExercise?: ReadonlyMap<string, ExercisePrRecord>;
  exercisePrefs?: Record<string, ExercisePreference>;
  targetDate?: string;
  editingEntry?: SessionLogEntry | null;
  hapticsEnabled: boolean;
  onClose: () => void;
  onChangeUnitPref?: (exerciseName: string, unit: WeightUnit) => void;
  onOpenPlateCalc?: (weight: number, unit: WeightUnit, onApply: (wt: number, u: WeightUnit) => void) => void;
  onQueueExercise?: (
    item: Omit<QueueItem, 'id' | 'row'>,
    options: { unit: WeightUnit; rawWeight: number }
  ) => void;
  onLogExercise: (payload: LogSetPayload) => void;
  onUpdateExercise?: (localId: string, payload: LogSetPayload) => void;
}

export const AddExerciseSheet: React.FC<AddExerciseSheetProps> = ({
  open,
  initialMode = 'queue',
  exercises,
  sessionLog = [],
  prRecordsByExercise,
  exercisePrefs = {},
  targetDate,
  editingEntry = null,
  hapticsEnabled,
  onClose,
  onChangeUnitPref,
  onOpenPlateCalc,
  onQueueExercise,
  onLogExercise,
  onUpdateExercise,
}) => {
  const [mode, setMode] = useState<AddExerciseMode>(initialMode);
  const [query, setQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [date, setDate] = useState<string>(() => targetDate || getTodayISO());
  const [muscleGroup, setMuscleGroup] = useState<string>('Chest');
  const [unit, setUnit] = useState<WeightUnit>('lb');
  const [weight, setWeight] = useState<number>(45);
  const [reps, setReps] = useState<number>(10);
  const [sets, setSets] = useState<number>(3);
  const [rir, setRir] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const lastAutofilledRef = useRef<string>('');

  useModalBackHandler(open, onClose);

  const latestByExercise = useMemo(
    () => buildLatestExerciseTargets(sessionLog),
    [sessionLog]
  );

  // Always reset cleanly on fresh open so cancelled drafts never leak into future opens
  useEffect(() => {
    if (!open) return;
    lastAutofilledRef.current = '';
    setShowSuggestions(false);

    if (editingEntry) {
      const p = editingEntry.payload;
      setMode('instant');
      setQuery(p.exercise);
      setDate(p.date || getTodayISO());
      setMuscleGroup(p.muscleGroup);
      setUnit('lb');
      setWeight(p.weight);
      setReps(p.reps);
      setSets(p.sets);
      setRir(p.rir ?? '');
      setNotes(p.notes ?? '');
    } else {
      const resolvedDate = targetDate || getTodayISO();
      const isPastDate = resolvedDate !== getTodayISO();
      setMode(!onQueueExercise || isPastDate ? 'instant' : initialMode);
      setDate(resolvedDate);
      setQuery('');
      setMuscleGroup('Chest');
      setUnit('lb');
      setWeight(45);
      setReps(10);
      setSets(3);
      setRir('');
      setNotes('');
    }
  }, [open, editingEntry, initialMode, onQueueExercise, targetDate]);

  const todayIso = getTodayISO();
  const isTodaySelected = date === todayIso;
  const effectiveWeightLb = unit === 'kg' ? kgToLb(weight) : weight;

  const currentPrRecord = useMemo(() => {
    const key = normalizeExerciseKey(query);
    if (!key) return undefined;
    return prRecordsByExercise?.get(key);
  }, [prRecordsByExercise, query]);

  const prEval = useMemo(
    () =>
      editingEntry
        ? {
            isWeightPr: false,
            is1RmPr: false,
            isRepPr: false,
            weightDelta: 0,
            oneRmDelta: 0,
            repDelta: 0,
            est1Rm: 0,
          }
        : evaluateExercisePr(currentPrRecord, effectiveWeightLb, reps),
    [currentPrRecord, editingEntry, effectiveWeightLb, reps]
  );

  const matchedLastEntry = useMemo(() => {
    if (editingEntry) return null;
    const key = query.trim().toLowerCase();
    if (!key) return null;
    return latestByExercise.get(key) ?? null;
  }, [editingEntry, latestByExercise, query]);

  const filteredExercises = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return exercises.slice(0, 12);
    return exercises.filter((name) => name.toLowerCase().includes(q)).slice(0, 12);
  }, [exercises, query]);

  if (!open) return null;

  const applyAutofillFromHistory = (name: string) => {
    if (editingEntry) return;
    const key = name.trim().toLowerCase();
    if (!key || lastAutofilledRef.current === key) return;
    const prefUnit = exercisePrefs[key]?.unit ?? 'lb';
    const prev = latestByExercise.get(key);
    if (prev) {
      lastAutofilledRef.current = key;
      setMuscleGroup(prev.muscleGroup || inferMuscleGroup(name));
      setUnit(prefUnit);
      setWeight(prefUnit === 'kg' ? lbToKg(prev.weight) : prev.weight);
      setReps(prev.reps);
      setSets(prev.sets);
    } else {
      setUnit(prefUnit);
      const guessed = inferMuscleGroup(name);
      if (guessed !== 'Other') setMuscleGroup(guessed);
    }
  };

  const handleSelectSuggestion = (name: string) => {
    triggerHaptic(10, hapticsEnabled);
    setQuery(name);
    applyAutofillFromHistory(name);
    setShowSuggestions(false);
  };

  const handleSwitchUnit = () => {
    const nextUnit: WeightUnit = unit === 'lb' ? 'kg' : 'lb';
    triggerHaptic(8, hapticsEnabled);
    setWeight((prev) => (nextUnit === 'kg' ? lbToKg(prev) : kgToLb(prev)));
    setUnit(nextUnit);
    if (query.trim()) {
      onChangeUnitPref?.(query.trim(), nextUnit);
    }
  };

  const safeSets = Math.max(1, Math.round(sets));
  const safeReps = Math.max(1, Math.round(reps));
  const isQueueMode = !editingEntry && mode === 'queue' && Boolean(onQueueExercise);

  const submitToQueue = () => {
    const exerciseName = query.trim();
    if (!exerciseName || !onQueueExercise) return;

    const finalWeightLb = unit === 'kg' ? kgToLb(weight) : Math.max(0, round1(weight));
    onQueueExercise(
      {
        date: getTodayISO(),
        muscleGroup,
        exercise: exerciseName,
        sets: safeSets,
        reps: safeReps,
        weight: finalWeightLb,
        notes: notes.trim(),
      },
      { unit, rawWeight: Math.max(0, round1(weight)) }
    );
    onClose();
  };

  const submitInstantLog = () => {
    const exerciseName = query.trim();
    if (!exerciseName) return;

    const finalWeightLb = unit === 'kg' ? kgToLb(weight) : Math.max(0, round1(weight));
    const trimmedNotes = notes.trim();
    const finalNotes =
      unit === 'kg'
        ? trimmedNotes
          ? `${trimmedNotes} · ${weight} kg`
          : `${weight} kg`
        : trimmedNotes;

    const payload: LogSetPayload = {
      entryId: editingEntry?.payload.entryId ?? editingEntry?.localId,
      queueId: editingEntry?.payload.queueId ?? '',
      date: date || getTodayISO(),
      muscleGroup,
      exercise: exerciseName,
      sets: safeSets,
      reps: safeReps,
      weight: finalWeightLb,
      rir,
      notes: finalNotes,
    };

    if (editingEntry && onUpdateExercise) {
      onUpdateExercise(editingEntry.localId, payload);
    } else {
      onLogExercise(payload);
    }

    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isQueueMode) {
      submitToQueue();
    } else {
      submitInstantLog();
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add Exercise"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        {/* Drag Handle + Header */}
        <div className="shrink-0 border-b border-zinc-800/80 px-4 pb-3 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-zinc-700 sm:hidden" />
          <div className="flex items-center justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold tracking-tight text-white">
                  {editingEntry ? 'Edit Logged Set' : 'Add Exercise'}
                </h2>
                {isQueueMode ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                    <ListPlus className="h-3 w-3" />
                    <span>Active Queue</span>
                  </span>
                ) : (
                  <label className="relative inline-flex cursor-pointer items-center gap-1 rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 text-[11px] font-bold transition hover:border-emerald-500/50">
                    <Calendar className="h-3 w-3 text-emerald-400" />
                    <span className={isTodaySelected ? 'text-emerald-300' : 'text-amber-300'}>
                      {isTodaySelected ? 'Today' : date}
                    </span>
                    <input
                      type="date"
                      value={date}
                      max={todayIso}
                      aria-label="Workout date"
                      onChange={(e) => {
                        if (e.target.value) setDate(e.target.value);
                      }}
                      className="absolute inset-0 cursor-pointer opacity-0"
                    />
                  </label>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                {editingEntry
                  ? 'Update weight, reps, sets, RIR, or notes'
                  : isQueueMode
                    ? 'Add to Active Queue to log set-by-set with rest timer'
                    : 'Instant log completed sets straight to Google Sheets'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Add Exercise"
              className="flex h-[44px] w-[44px] items-center justify-center rounded-xl bg-zinc-800/80 text-zinc-300 transition hover:text-white active:scale-95"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {!editingEntry && onQueueExercise && (
            <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 p-1">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8, hapticsEnabled);
                  setMode('queue');
                }}
                className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-extrabold transition ${
                  mode === 'queue'
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <ListPlus className="h-4 w-4" />
                <span>Add to Queue</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8, hapticsEnabled);
                  setMode('instant');
                }}
                className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-extrabold transition ${
                  mode === 'instant'
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Zap className="h-4 w-4" />
                <span>Instant Log</span>
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Form Body */}
        <form noValidate onSubmit={handleSubmit} className="app-scroll flex-1 space-y-4 px-4 py-4">
          {/* Exercise Autocomplete */}
          <div className="relative">
            <label
              htmlFor="exercise-search"
              className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
            >
              Exercise
            </label>
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-zinc-500" />
              <input
                id="exercise-search"
                type="text"
                autoComplete="off"
                value={query}
                onFocus={() => setShowSuggestions(true)}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuery(val);
                  setShowSuggestions(true);
                  if (!editingEntry && val.trim().length >= 3) {
                    applyAutofillFromHistory(val);
                  }
                }}
                placeholder="Search or type exercise name..."
                className="min-h-[48px] w-full rounded-xl border border-zinc-700 bg-zinc-950 pl-10 pr-10 text-base font-semibold text-white placeholder:font-normal placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setShowSuggestions(true);
                  }}
                  aria-label="Clear exercise name"
                  className="absolute right-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {showSuggestions && filteredExercises.length > 0 && (
              <div className="mt-1.5 max-h-48 overflow-y-auto rounded-xl border border-zinc-700/80 bg-zinc-950 p-1 shadow-xl">
                {filteredExercises.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => handleSelectSuggestion(ex)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-zinc-100 transition hover:bg-zinc-800 active:bg-zinc-800"
                  >
                    <span className="truncate">{ex}</span>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getMuscleBadgeStyle(
                        inferMuscleGroup(ex)
                      )}`}
                    >
                      {inferMuscleGroup(ex)}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {(matchedLastEntry || (currentPrRecord?.bestWeight ?? 0) > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {matchedLastEntry && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                    <History className="h-3 w-3 shrink-0" />
                    <span>
                      Last: {matchedLastEntry.sets}×{matchedLastEntry.reps} @{' '}
                      {matchedLastEntry.weight} lb · {matchedLastEntry.date}
                    </span>
                  </span>
                )}
                {currentPrRecord && currentPrRecord.bestWeight > 0 && !prEval.isWeightPr && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] font-bold tabular-nums text-zinc-300">
                    <Award className="h-3 w-3 shrink-0 text-amber-400" />
                    <span>PR: {currentPrRecord.bestWeight} lb</span>
                  </span>
                )}
                {prEval.isWeightPr ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/15 px-2.5 py-1 text-[11px] font-extrabold tabular-nums text-amber-300">
                    <Award className="h-3 w-3 shrink-0 text-amber-300" />
                    <span>Weight PR ({formatWeightDelta(prEval.weightDelta)})!</span>
                  </span>
                ) : prEval.isRepPr ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-extrabold tabular-nums text-emerald-300">
                    <Award className="h-3 w-3 shrink-0" />
                    <span>Rep PR (+{prEval.repDelta} reps)!</span>
                  </span>
                ) : prEval.is1RmPr ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-extrabold tabular-nums text-sky-300">
                    <Award className="h-3 w-3 shrink-0" />
                    <span>Est 1RM PR ({prEval.est1Rm} lb)!</span>
                  </span>
                ) : null}
              </div>
            )}
          </div>

          {/* Muscle Group Selector */}
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Muscle Group
            </span>
            <div className="flex flex-wrap gap-1.5">
              {MUSCLE_GROUPS.map((group) => {
                const active = muscleGroup === group;
                return (
                  <button
                    key={group}
                    type="button"
                    onClick={() => {
                      triggerHaptic(10, hapticsEnabled);
                      setMuscleGroup(group);
                    }}
                    className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition active:scale-95 ${
                      active
                        ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {group}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Big Steppers + Unit / Plate Calculator Toolbar */}
          <div className="space-y-3">
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={handleSwitchUnit}
                className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-extrabold uppercase text-zinc-200 transition active:scale-95"
              >
                Unit: {unit}
              </button>
              {onOpenPlateCalc && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenPlateCalc(weight, unit, (nextWt, nextU) => {
                      setWeight(nextWt);
                      setUnit(nextU);
                      if (query.trim()) onChangeUnitPref?.(query.trim(), nextU);
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-bold text-emerald-300 transition active:scale-95"
                >
                  <Disc className="h-3.5 w-3.5" />
                  <span>Plate Calc</span>
                </button>
              )}
            </div>

            <NumberStepper
              label={isQueueMode ? 'Target Weight' : 'Weight'}
              unit={unit === 'kg' ? `kg (≈ ${effectiveWeightLb} lb)` : 'lb'}
              value={weight}
              step={2.5}
              min={0}
              max={2500}
              allowDecimal
              hapticsEnabled={hapticsEnabled}
              onChange={setWeight}
            />

            <div className="grid grid-cols-2 gap-2.5">
              <NumberStepper
                label={isQueueMode ? 'Target Reps' : 'Reps'}
                value={reps}
                step={1}
                min={1}
                max={200}
                compact
                hapticsEnabled={hapticsEnabled}
                onChange={setReps}
              />
              <NumberStepper
                label={isQueueMode ? 'Working Sets' : 'Sets'}
                value={sets}
                step={1}
                min={1}
                max={50}
                compact
                hapticsEnabled={hapticsEnabled}
                onChange={setSets}
              />
            </div>
          </div>

          {/* RIR Pills (only when logging already-completed sets) */}
          {!isQueueMode && (
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                RIR (Optional)
              </span>
              <div className="grid grid-cols-4 gap-2">
                {RIR_OPTIONS.map((opt) => {
                  const selected = rir === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        triggerHaptic(10, hapticsEnabled);
                        setRir((prev) => (prev === opt ? '' : opt));
                      }}
                      className={`min-h-[44px] rounded-xl border text-sm font-bold transition active:scale-95 ${
                        selected
                          ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                          : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Notes */}
          <div>
            <label
              htmlFor="add-notes"
              className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
            >
              {isQueueMode ? 'Queue Note / Setup Cue (Optional)' : 'Notes (Optional)'}
            </label>
            <input
              id="add-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                isQueueMode
                  ? 'e.g. Seat 4, pause at bottom...'
                  : 'e.g. Drop set, slow eccentric...'
              }
              maxLength={140}
              className="min-h-[46px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Submit Actions */}
          <div className="space-y-2 pt-0.5">
            <button
              type="submit"
              disabled={!query.trim()}
              className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98] disabled:bg-zinc-800 disabled:text-zinc-500 disabled:shadow-none"
            >
              {editingEntry ? (
                <>
                  <Check className="h-5 w-5" strokeWidth={3} />
                  <span>Save Changes</span>
                </>
              ) : isQueueMode ? (
                <>
                  <ListPlus className="h-5 w-5" strokeWidth={2.8} />
                  <span>
                    Add to Queue ({safeSets} × {safeReps})
                  </span>
                </>
              ) : (
                <>
                  <Check className="h-5 w-5" strokeWidth={3} />
                  <span>
                    {isTodaySelected
                      ? `Instant Log ${safeSets} ${safeSets === 1 ? 'Set' : 'Sets'} to Sheet`
                      : `Log Exercise (${date})`}
                  </span>
                </>
              )}
            </button>

            {!editingEntry && isQueueMode && (
              <button
                type="button"
                disabled={!query.trim()}
                onClick={submitInstantLog}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/90 px-4 text-xs font-extrabold text-zinc-200 transition hover:bg-zinc-800 active:scale-[0.98] disabled:opacity-45"
              >
                <CheckCheck className="h-4 w-4 text-emerald-400" />
                <span>
                  Instant Log All {safeSets} {safeSets === 1 ? 'Set' : 'Sets'} to Sheet
                </span>
              </button>
            )}

            {!editingEntry && !isQueueMode && onQueueExercise && (
              <button
                type="button"
                disabled={!query.trim()}
                onClick={submitToQueue}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/90 px-4 text-xs font-extrabold text-zinc-200 transition hover:bg-zinc-800 active:scale-[0.98] disabled:opacity-45"
              >
                <ListPlus className="h-4 w-4 text-emerald-400" />
                <span>Add to Today&apos;s Queue Instead</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
