import React, { useEffect, useState } from 'react';
import {
  Barcode,
  Bookmark,
  BookmarkCheck,
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Copy,
  Droplet,
  Dumbbell,
  Flame,
  Footprints,
  Leaf,
  PenLine,
  Plus,
  Scale,
  Search,
  Sparkles,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import {
  DEFAULT_BODY_WEIGHT_LB,
  DEFAULT_FIBER_TARGET_G,
  DEFAULT_WATER_TARGET_OZ,
  getMuscleBadgeStyle,
  getTodayISO,
  STORAGE_KEYS,
} from '../config';
import type {
  ActivityBurnEntry,
  DailyNutritionStat,
  MealCategory,
  MedicationLogEntry,
  MedicationLogPayload,
  NutritionLogEntry,
  NutritionSource,
  SavedMeal,
  SessionLogEntry,
  WeightLogEntry,
} from '../types';
import { getHydrationStatus } from '../utils/bodycomp';
import {
  buildWeekStripDates,
  formatDateBarLabel,
  round1,
  shiftIsoDate,
} from '../utils/date';
import { triggerHaptic } from '../utils/feedback';
import type { AddMealInitialMode } from './AddMealSheet';
import { NumberStepper } from './NumberStepper';
import { RetaTrendCard } from './RetaTrendCard';
import { SortableGroup, SortableItem } from './Sortable';

interface NutritionViewProps {
  entries: NutritionLogEntry[];
  sessionEntries: SessionLogEntry[];
  weightLog: WeightLogEntry[];
  dailyNutritionStats?: DailyNutritionStat[];
  savedMeals: SavedMeal[];
  selectedDate: string;
  sheetDaySummary?: DailyNutritionStat | null;
  calorieTarget: number;
  proteinTarget: number;
  defaultBodyWeightLb?: number;
  pendingCount: number;
  isRetrying: boolean;
  latestWeight: WeightLogEntry | null;
  todayWeightLogged: boolean;
  todaySteps: number;
  stepCaloriesBurned: number;
  todayActivities: ActivityBurnEntry[];
  hapticsEnabled: boolean;
  onSelectDate: (iso: string) => void;
  onOpenAddMeal: (mode: AddMealInitialMode) => void;
  onEditEntry: (entry: NutritionLogEntry) => void;
  onRepeatMealToday: (entry: NutritionLogEntry) => void;
  onOpenAddExercise?: () => void;
  onEditLift?: (entry: SessionLogEntry) => void;
  onDeleteLift?: (localId: string) => void;
  onOpenMovement: (section: 'steps' | 'workout') => void;
  onLogWeight: (weight: number, notes: string) => void;
  onRetryOffline: () => void;
  onDeleteEntry: (localId: string) => void;
  onQuickLogSavedMeal: (saved: SavedMeal, multiplier?: number) => void;
  onSaveMeal: (mealData: Omit<SavedMeal, 'id' | 'createdAt' | 'useCount'>) => void;
  onDeleteSavedMeal: (id: string) => void;
  waterByDate?: Record<string, number>;
  waterTargetOz?: number;
  fiberTargetG?: number;
  sodiumLimitMg?: number;
  onSetWater?: (dateIso: string, totalOz: number) => void;
  onCopyDayMeals?: (sourceDate: string, targetDate: string) => void;
  onCopyMealToDate?: (sourceDate: string, meal: MealCategory, targetDate: string) => void;
  showMedicationTracking?: boolean;
  medicationLog?: MedicationLogEntry[];
  medicationName?: string;
  medicationCadenceDays?: number;
  onLogMedication?: (payload: Omit<MedicationLogPayload, 'type'>) => void;
  onOpenMedicationTracker?: () => void;
}

const SOURCE_LABELS: Record<NutritionSource, string> = {
  photo: 'Photo AI',
  text: 'AI Estimate',
  barcode: 'Barcode',
  manual: 'Manual',
  saved: 'Quick Meal',
};

const QUICK_MULTIPLIERS = [0.5, 1, 1.5, 2] as const;

export const NutritionView: React.FC<NutritionViewProps> = ({
  entries,
  sessionEntries,
  weightLog,
  dailyNutritionStats = [],
  savedMeals,
  selectedDate,
  sheetDaySummary,
  calorieTarget,
  proteinTarget,
  defaultBodyWeightLb = DEFAULT_BODY_WEIGHT_LB,
  pendingCount,
  isRetrying,
  latestWeight,
  todayWeightLogged,
  todaySteps,
  stepCaloriesBurned,
  todayActivities,
  hapticsEnabled,
  onSelectDate,
  onOpenAddMeal,
  onEditEntry,
  onRepeatMealToday,
  onOpenAddExercise,
  onEditLift,
  onDeleteLift,
  onOpenMovement,
  onLogWeight,
  onRetryOffline,
  onDeleteEntry,
  onQuickLogSavedMeal,
  onSaveMeal,
  onDeleteSavedMeal,
  waterByDate = {},
  waterTargetOz = DEFAULT_WATER_TARGET_OZ,
  fiberTargetG = DEFAULT_FIBER_TARGET_G,
  onSetWater,
  onCopyDayMeals,
  onCopyMealToDate,
  showMedicationTracking = false,
  medicationLog = [],
  medicationName,
  medicationCadenceDays,
  onLogMedication,
  onOpenMedicationTracker,
}) => {
  const today = getTodayISO();
  const isViewingToday = selectedDate === today;
  const yesterdayIso = shiftIsoDate(today, -1);
  const previousDayIso = shiftIsoDate(selectedDate, -1);
  const todayEntries = entries.filter((e) => e.payload.date === selectedDate);
  const yesterdayEntries = entries.filter((e) => e.payload.date === yesterdayIso);
  const previousDayEntries = entries.filter((e) => e.payload.date === previousDayIso);
  const dayWorkouts = sessionEntries.filter((s) => s.payload.date === selectedDate);
  const dayWeightEntry = weightLog.find((w) => w.date === selectedDate) ?? null;
  const displayWeight = dayWeightEntry ?? latestWeight;
  const selectedDayWeightLogged = dayWeightEntry !== null || (isViewingToday && todayWeightLogged);
  const dateInfo = formatDateBarLabel(selectedDate, today);
  const stripDates = buildWeekStripDates(selectedDate, today);

  const foodDatesSet = new Set<string>();
  for (const e of entries) foodDatesSet.add(e.payload.date);
  for (const ds of dailyNutritionStats) {
    if (ds.meals > 0 || ds.calories > 0) foodDatesSet.add(ds.date);
  }
  const workoutOrWeightDatesSet = new Set<string>();
  for (const s of sessionEntries) workoutOrWeightDatesSet.add(s.payload.date);
  for (const w of weightLog) workoutOrWeightDatesSet.add(w.date);

  const [showWeightEditor, setShowWeightEditor] = useState(false);
  const [weightDraft, setWeightDraft] = useState<number>(
    latestWeight?.weight ?? defaultBodyWeightLb
  );
  const [weightNotes, setWeightNotes] = useState('');
  const [quickMultipliers, setQuickMultipliers] = useState<Record<string, number>>({});
  const [showCaloriesEaten, setShowCaloriesEaten] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.calorieDisplayMode) === 'eaten';
    } catch {
      return false;
    }
  });
  const [showProteinLeft, setShowProteinLeft] = useState<boolean>(false);

  const handleToggleCalorieMode = () => {
    triggerHaptic(8, hapticsEnabled);
    setShowCaloriesEaten((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEYS.calorieDisplayMode, next ? 'eaten' : 'left');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleToggleProteinMode = () => {
    triggerHaptic(8, hapticsEnabled);
    setShowProteinLeft((prev) => !prev);
  };

  useEffect(() => {
    if (!showWeightEditor && latestWeight?.weight) {
      setWeightDraft(latestWeight.weight);
    }
  }, [latestWeight?.weight, showWeightEditor]);

  const rawLocalTotals = todayEntries.reduce(
    (acc, e) => ({
      calories: acc.calories + e.payload.calories,
      protein: acc.protein + e.payload.protein,
      carbs: acc.carbs + e.payload.carbs,
      fat: acc.fat + e.payload.fat,
      fiber: acc.fiber + (e.payload.fiber ?? 0),
      sodium: acc.sodium + (e.payload.sodium ?? 0),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sodium: 0 }
  );
  const localTotals = {
    calories: Math.round(rawLocalTotals.calories),
    protein: round1(rawLocalTotals.protein),
    carbs: round1(rawLocalTotals.carbs),
    fat: round1(rawLocalTotals.fat),
    fiber: round1(rawLocalTotals.fiber),
    sodium: Math.round(rawLocalTotals.sodium),
  };

  const useSheetFallback =
    todayEntries.length === 0 && Boolean(sheetDaySummary && sheetDaySummary.meals > 0);

  const totals = useSheetFallback && sheetDaySummary
    ? {
        calories: sheetDaySummary.calories,
        protein: sheetDaySummary.protein,
        carbs: sheetDaySummary.carbs,
        fat: sheetDaySummary.fat,
        fiber: 0,
        sodium: 0,
      }
    : localTotals;

  const waterConsumedOz = waterByDate[selectedDate] ?? 0;
  const hydration = getHydrationStatus(waterConsumedOz, waterTargetOz);
  const cupOz = 8;
  const targetCups = Math.max(1, Math.round(hydration.targetOz / cupOz));
  const filledCups = Math.max(0, Math.round(waterConsumedOz / cupOz));
  const displayCups = Math.min(20, Math.max(targetCups, filledCups + (filledCups >= targetCups ? 1 : 0)));
  const remainingMacroKcal = Math.max(0, calorieTarget - proteinTarget * 4);
  const fatTargetG = Math.max(
    25,
    Math.round(Math.min(calorieTarget * 0.25, remainingMacroKcal * 0.45) / 9)
  );
  const carbTargetG = Math.max(
    20,
    Math.round(Math.max(0, remainingMacroKcal - fatTargetG * 9) / 4)
  );
  const carbPct = Math.min(100, Math.round((totals.carbs / Math.max(1, carbTargetG)) * 100));
  const fatPct = Math.min(100, Math.round((totals.fat / Math.max(1, fatTargetG)) * 100));
  const fiberPct = Math.min(100, Math.round((totals.fiber / Math.max(1, fiberTargetG)) * 100));
  const fiberHit = totals.fiber >= fiberTargetG && fiberTargetG > 0;

  // Burned calories (daily steps + logged workouts) are tracked separately and not added to the food calorie counter
  const workoutCaloriesBurned = todayActivities.reduce(
    (sum, a) => sum + a.payload.caloriesBurned,
    0
  );
  const totalMovementBurn = stepCaloriesBurned + workoutCaloriesBurned;
  const calRemaining = calorieTarget - totals.calories;

  const ringPct = Math.min(1, totals.calories / Math.max(1, calorieTarget));
  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - ringPct);

  const proPct = Math.min(100, Math.round((totals.protein / Math.max(1, proteinTarget)) * 100));
  const proteinRemaining = Math.round((proteinTarget - totals.protein) * 10) / 10;

  const handleWeightSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (weightDraft <= 0) return;
    onLogWeight(Math.round(weightDraft * 10) / 10, weightNotes.trim());
    setWeightNotes('');
    setShowWeightEditor(false);
  };

  return (
    <SortableGroup scope="nutrition-cards" className="gap-3.5" hapticsEnabled={hapticsEnabled}>
      {/* Multi-Day Navigator + 7-Day Strip + Calendar Picker */}
      <SortableItem id="date-nav">
      <div className="space-y-2 rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(8, hapticsEnabled);
              onSelectDate(shiftIsoDate(selectedDate, -1));
            }}
            aria-label="Previous day"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-300 transition hover:text-white active:scale-95"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
            <label className="relative flex cursor-pointer items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/80 px-2.5 py-1.5 transition hover:border-zinc-700">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate text-xs font-extrabold text-white">
                <span className={isViewingToday ? 'text-emerald-300' : 'text-amber-300'}>
                  {dateInfo.prefix}
                </span>{' '}
                <span className="text-zinc-500">·</span> {dateInfo.dateText}
              </span>
              <input
                type="date"
                value={selectedDate}
                max={today}
                aria-label="Pick log date"
                onChange={(e) => {
                  if (e.target.value) {
                    triggerHaptic(8, hapticsEnabled);
                    onSelectDate(e.target.value);
                  }
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>

            {!isViewingToday && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8, hapticsEnabled);
                  onSelectDate(today);
                }}
                className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-extrabold text-emerald-300 transition active:scale-95"
              >
                Today
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={selectedDate >= today}
            onClick={() => {
              triggerHaptic(8, hapticsEnabled);
              onSelectDate(shiftIsoDate(selectedDate, 1));
            }}
            aria-label="Next day"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-300 transition hover:text-white active:scale-95 disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* 7-Day Tap Strip with Logged Activity Dots */}
        <div className="grid grid-cols-7 gap-1">
          {stripDates.map((iso) => {
            const [y, m, d] = iso.split('-').map(Number);
            const dt = y && m && d ? new Date(y, m - 1, d) : new Date();
            const wk = dt.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 3);
            const active = iso === selectedDate;
            const isTodayCell = iso === today;
            const hasFood = foodDatesSet.has(iso);
            const hasLiftOrWt = workoutOrWeightDatesSet.has(iso);

            return (
              <button
                key={iso}
                type="button"
                onClick={() => {
                  triggerHaptic(6, hapticsEnabled);
                  onSelectDate(iso);
                }}
                className={`flex flex-col items-center justify-center rounded-xl border py-1.5 transition active:scale-95 ${
                  active
                    ? 'border-emerald-400/70 bg-emerald-500/20 text-white'
                    : isTodayCell
                      ? 'border-zinc-700 bg-zinc-950 text-zinc-200'
                      : 'border-zinc-800/70 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span className="text-[9px] font-bold uppercase">{wk}</span>
                <span className="mt-0.5 text-xs font-extrabold tabular-nums">{d}</span>
                <div className="mt-1 flex h-1.5 items-center gap-0.5">
                  {hasFood && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                  {hasLiftOrWt && <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />}
                </div>
              </button>
            );
          })}
        </div>

        {/* Quick copy actions */}
        {onCopyDayMeals &&
          (isViewingToday
            ? yesterdayEntries.length > 0
            : previousDayEntries.length > 0 || todayEntries.length > 0) && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {isViewingToday && yesterdayEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10, hapticsEnabled);
                    onCopyDayMeals(yesterdayIso, today);
                  }}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-extrabold text-emerald-300 transition active:scale-95"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy yesterday ({yesterdayEntries.length})</span>
                </button>
              )}
              {!isViewingToday && previousDayEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10, hapticsEnabled);
                    onCopyDayMeals(previousDayIso, selectedDate);
                  }}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-[11px] font-bold text-zinc-300 transition active:scale-95"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy previous day ({previousDayEntries.length})</span>
                </button>
              )}
              {!isViewingToday && todayEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10, hapticsEnabled);
                    onCopyDayMeals(selectedDate, today);
                  }}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 text-[11px] font-extrabold text-emerald-300 transition active:scale-95"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy this day → Today ({todayEntries.length})</span>
                </button>
              )}
            </div>
          )}
      </div>
      </SortableItem>

      {/* Pending Offline Sync Banner */}
      {pendingCount > 0 && (
        <SortableItem id="pending-banner">
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-amber-300">
              {pendingCount} meal{pendingCount === 1 ? '' : 's'} waiting to sync
            </p>
            <p className="text-xs text-amber-200/80">Saved locally — auto-retries online.</p>
          </div>
          <button
            type="button"
            onClick={onRetryOffline}
            disabled={isRetrying}
            className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-extrabold text-zinc-950 transition active:scale-95 disabled:opacity-60"
          >
            <CloudUpload className="h-4 w-4" />
            <span>{isRetrying ? 'Syncing...' : 'Retry Sync'}</span>
          </button>
        </div>
        </SortableItem>
      )}

      {/* BitePal-inspired Hero Calorie Ring & Macro Dashboard */}
      <SortableItem id="calorie-hero">
      <section className="rounded-3xl border border-zinc-800/90 bg-gradient-to-b from-zinc-900 to-zinc-900/90 p-4 shadow-xl shadow-black/40">
        <div className="flex items-center gap-4">
          {/* Circular Calorie Budget Ring (Tap to swap between kcal left and kcal eaten) */}
          <button
            type="button"
            onClick={handleToggleCalorieMode}
            aria-label={
              showCaloriesEaten
                ? `${totals.calories.toLocaleString()} calories eaten. Tap to show calories left.`
                : `${Math.abs(calRemaining).toLocaleString()} calories ${calRemaining >= 0 ? 'left' : 'over'}. Tap to show calories eaten.`
            }
            title="Tap to swap between calories eaten and calories left"
            className="relative flex h-[112px] w-[112px] shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <svg className="h-full w-full -rotate-90" viewBox="0 0 112 112">
              <circle
                cx="56"
                cy="56"
                r={ringRadius}
                fill="none"
                stroke="#27272a"
                strokeWidth="10"
              />
              <circle
                cx="56"
                cy="56"
                r={ringRadius}
                fill="none"
                stroke={calRemaining < 0 ? '#fbbf24' : '#10b981'}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="transition-all duration-300"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
              <span
                className={`text-xl font-black leading-none tabular-nums ${
                  calRemaining < 0
                    ? 'text-amber-300'
                    : showCaloriesEaten
                      ? 'text-emerald-300'
                      : 'text-white'
                }`}
              >
                {showCaloriesEaten
                  ? totals.calories.toLocaleString()
                  : Math.abs(calRemaining).toLocaleString()}
              </span>
              <span
                className={`mt-1 text-[10px] font-bold uppercase tracking-wider ${
                  showCaloriesEaten ? 'text-emerald-400' : 'text-zinc-400'
                }`}
              >
                {showCaloriesEaten
                  ? 'kcal eaten'
                  : calRemaining >= 0
                    ? 'kcal left'
                    : 'kcal over'}
              </span>
            </div>
          </button>

          {/* Right Summary & Protein Goal */}
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <button
                type="button"
                onClick={handleToggleCalorieMode}
                title="Tap to swap eaten and left"
                className="cursor-pointer rounded-xl bg-zinc-950/80 px-1.5 py-1.5 transition hover:bg-zinc-950 active:scale-95"
              >
                <p className="text-[9px] font-bold uppercase text-zinc-500">Goal</p>
                <p className="text-xs font-extrabold tabular-nums text-zinc-200">
                  {calorieTarget.toLocaleString()}
                </p>
              </button>
              <button
                type="button"
                onClick={handleToggleCalorieMode}
                title="Tap to swap eaten and left"
                className="cursor-pointer rounded-xl bg-zinc-950/80 px-1.5 py-1.5 transition hover:bg-zinc-950 active:scale-95"
              >
                <p className="text-[9px] font-bold uppercase text-zinc-500">
                  {showCaloriesEaten
                    ? calRemaining >= 0
                      ? 'Left'
                      : 'Over'
                    : 'Eaten'}
                </p>
                <p
                  className={`text-xs font-extrabold tabular-nums ${
                    showCaloriesEaten && calRemaining < 0 ? 'text-amber-300' : 'text-white'
                  }`}
                >
                  {showCaloriesEaten
                    ? Math.abs(calRemaining).toLocaleString()
                    : totals.calories.toLocaleString()}
                </p>
              </button>
              <button
                type="button"
                onClick={() => onOpenMovement('steps')}
                title="Burned calories (tracked separately)"
                className="cursor-pointer rounded-xl border border-zinc-800 bg-zinc-950/80 px-1.5 py-1.5 transition hover:border-emerald-500/35 active:scale-95"
              >
                <p className="text-[9px] font-bold uppercase text-emerald-400">Burned</p>
                <p className="text-xs font-extrabold tabular-nums text-emerald-300">
                  {totalMovementBurn.toLocaleString()}
                </p>
              </button>
            </div>

            {/* Protein Bar (Tap to swap between eaten and left) */}
            <button
              type="button"
              onClick={handleToggleProteinMode}
              title="Tap to swap between protein eaten and protein left"
              className="block w-full cursor-pointer text-left transition active:scale-[0.99]"
            >
              <div className="mb-1 flex items-baseline justify-between">
                <span className="text-[11px] font-bold text-emerald-400">Protein</span>
                <span className="text-xs font-extrabold tabular-nums text-emerald-300">
                  {showProteinLeft ? (
                    <>
                      {Math.abs(proteinRemaining)}g{' '}
                      <span className="font-semibold text-zinc-400">
                        {proteinRemaining >= 0 ? 'left' : 'over'}
                      </span>
                    </>
                  ) : (
                    <>
                      {totals.protein}g{' '}
                      <span className="font-semibold text-zinc-500">/ {proteinTarget}g</span>
                    </>
                  )}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${proPct}%` }}
                />
              </div>
            </button>
          </div>
        </div>

        {/* Carbs, Fats & Fiber Tracker */}
        <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-zinc-800/80 pt-3">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-2.5 py-2">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-sky-400">
                Carbs
              </span>
            </div>
            <p className="mt-0.5 text-xs font-extrabold tabular-nums text-sky-200">
              {round1(totals.carbs)}
              <span className="font-semibold text-zinc-500">/{carbTargetG}g</span>
            </p>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-sky-500 transition-all duration-300"
                style={{ width: `${carbPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-2.5 py-2">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wide text-amber-400">
                Fats
              </span>
            </div>
            <p className="mt-0.5 text-xs font-extrabold tabular-nums text-amber-200">
              {round1(totals.fat)}
              <span className="font-semibold text-zinc-500">/{fatTargetG}g</span>
            </p>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-amber-500 transition-all duration-300"
                style={{ width: `${fatPct}%` }}
              />
            </div>
          </div>

          <div
            className={`rounded-xl border px-2.5 py-2 ${
              fiberHit
                ? 'border-lime-500/40 bg-lime-500/10'
                : 'border-zinc-800 bg-zinc-950/70'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="flex items-center gap-0.5 text-[10px] font-bold uppercase tracking-wide text-lime-400">
                <Leaf className="h-2.5 w-2.5 text-lime-400" />
                Fiber
              </span>
              {fiberHit && <Check className="h-2.5 w-2.5 text-lime-400" strokeWidth={3} />}
            </div>
            <p className="mt-0.5 text-xs font-extrabold tabular-nums text-lime-200">
              {round1(totals.fiber)}
              <span className="font-semibold text-zinc-500">/{fiberTargetG}g</span>
            </p>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-lime-500 transition-all duration-300"
                style={{ width: `${fiberPct}%` }}
              />
            </div>
          </div>
        </div>
      </section>
      </SortableItem>

      {/* Log Food Card */}
      <SortableItem id="log-food">
      <section className="relative overflow-hidden rounded-2xl border border-emerald-500/35 bg-gradient-to-b from-emerald-500/12 via-zinc-900/95 to-zinc-900/95 p-3.5 shadow-lg shadow-black/30">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-300">
              <Utensils className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold tracking-tight text-white">Log Food</h2>
              <p className="text-[11px] text-zinc-400">
                {isViewingToday ? 'Add a meal to today' : `Add a meal to ${dateInfo.dateText}`}
              </p>
            </div>
          </div>
          <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-emerald-300">
            {todayEntries.length} logged
          </span>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onOpenAddMeal('photo')}
            className="flex min-h-[64px] items-center gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-left transition hover:border-emerald-400/60 hover:bg-emerald-500/15 active:scale-[0.98]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
              <Camera className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-extrabold text-emerald-100">Photo</span>
              <span className="block text-[10px] leading-tight text-emerald-200/60">
                Snap or upload
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenAddMeal('barcode')}
            className="flex min-h-[64px] items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-left transition hover:border-amber-500/45 hover:bg-zinc-900 active:scale-[0.98]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
              <Barcode className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-extrabold text-zinc-100">Barcode</span>
              <span className="block text-[10px] leading-tight text-zinc-500">
                Scan a package
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenAddMeal('search')}
            className="flex min-h-[64px] items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-left transition hover:border-emerald-500/45 hover:bg-zinc-900 active:scale-[0.98]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
              <Search className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-extrabold text-zinc-100">Search</span>
              <span className="block text-[10px] leading-tight text-zinc-500">
                Look up a food
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenAddMeal('text')}
            className="flex min-h-[64px] items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-left transition hover:border-sky-500/45 hover:bg-zinc-900 active:scale-[0.98]"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300">
              <Sparkles className="h-4.5 w-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-extrabold text-zinc-100">Describe</span>
              <span className="block text-[10px] leading-tight text-zinc-500">
                Type what you ate
              </span>
            </span>
          </button>
        </div>
      </section>
      </SortableItem>

      {/* Reta Trend & Active Dose Tracker Card (shown when medication tracking is enabled) */}
      {showMedicationTracking && (
        <SortableItem id="reta-trend">
        <RetaTrendCard
          entries={medicationLog}
          medicationName={medicationName}
          cadenceDays={medicationCadenceDays}
          selectedDate={selectedDate}
          todayIso={today}
          hapticsEnabled={hapticsEnabled}
          onLogMedication={onLogMedication}
          onOpenFullTracker={onOpenMedicationTracker}
        />
        </SortableItem>
      )}

      {/* Hydration Tracker (8 oz clickable cups) */}
      <SortableItem id="hydration">
      <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-sky-300">
            <Droplet className="h-3.5 w-3.5 text-sky-400" />
            Hydration
          </span>
          <span className="text-xs font-extrabold tabular-nums text-sky-200">
            {filledCups}{' '}
            <span className="text-[10px] font-semibold text-zinc-500">
              / {targetCups} cups ({waterConsumedOz} oz)
            </span>
          </span>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className="h-full rounded-full bg-sky-500 transition-all duration-300"
            style={{ width: `${hydration.pct}%` }}
          />
        </div>
        {onSetWater && (
          <>
            <div className="mt-3 grid grid-cols-6 gap-1.5 sm:grid-cols-7">
              {Array.from({ length: displayCups }, (_, idx) => {
                const cupNum = idx + 1;
                const filled = cupNum <= filledCups;
                const isBonusCup = cupNum > targetCups && !filled;
                return (
                  <button
                    key={cupNum}
                    type="button"
                    aria-label={
                      filled
                        ? `Cup ${cupNum} filled (${cupNum * cupOz} oz). Tap to ${
                            cupNum === filledCups ? 'remove' : `set to ${cupNum} cups`
                          }.`
                        : `Fill up to cup ${cupNum} (${cupNum * cupOz} oz)`
                    }
                    aria-pressed={filled}
                    onClick={() => {
                      triggerHaptic(8, hapticsEnabled);
                      const nextCups = cupNum === filledCups ? cupNum - 1 : cupNum;
                      onSetWater(selectedDate, Math.max(0, nextCups * cupOz));
                    }}
                    className={`group flex min-h-[44px] flex-col items-center justify-center rounded-xl border transition active:scale-90 ${
                      filled
                        ? 'border-sky-400/50 bg-sky-500/15 text-sky-300 shadow-xs shadow-sky-500/10'
                        : isBonusCup
                          ? 'border-dashed border-zinc-800 bg-zinc-950/50 text-zinc-600 hover:border-sky-500/35 hover:text-sky-400'
                          : 'border-zinc-800 bg-zinc-950/80 text-zinc-600 hover:border-sky-500/35 hover:text-zinc-400'
                    }`}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-5 w-5"
                      fill="none"
                      aria-hidden="true"
                    >
                      {filled && (
                        <path
                          d="M6.4 9.5h11.2l-1.1 9.6a1.5 1.5 0 0 1-1.5 1.3H9a1.5 1.5 0 0 1-1.5-1.3L6.4 9.5Z"
                          fill="currentColor"
                          fillOpacity="0.45"
                        />
                      )}
                      <path
                        d="M5 4.5h14l-1.5 14.6a2 2 0 0 1-2 1.8H8.5a2 2 0 0 1-2-1.8L5 4.5Z"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinejoin="round"
                      />
                      {filled && (
                        <path
                          d="M6.3 9.5c1.6-.8 3.2.8 4.8 0 1.6-.8 3.2.8 4.8 0 .6-.3 1.2-.2 1.8 0"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                      )}
                    </svg>
                    <span
                      className={`mt-0.5 text-[9px] font-bold leading-none tabular-nums ${
                        filled ? 'text-sky-200' : 'text-zinc-600'
                      }`}
                    >
                      {isBonusCup ? '+' : cupNum}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between text-[10px] font-semibold text-zinc-500">
              <span>Tap any cup · 1 cup = {cupOz} oz</span>
              <span className={filledCups >= targetCups ? 'text-emerald-400' : ''}>
                {filledCups >= targetCups
                  ? 'Goal hit ✓'
                  : `${targetCups - filledCups} cup${targetCups - filledCups === 1 ? '' : 's'} left`}
              </span>
            </div>
          </>
        )}
      </section>
      </SortableItem>

      {/* Weight Log + Steps & Movement Burn Row */}
      <SortableItem id="weight-movement">
      <div className="grid grid-cols-2 gap-2.5">
        {/* Weight Card */}
        <button
          type="button"
          onClick={() => {
            triggerHaptic(10, hapticsEnabled);
            setShowWeightEditor((v) => !v);
          }}
          className={`flex flex-col justify-between rounded-2xl border p-3.5 text-left transition active:scale-[0.98] ${
            showWeightEditor
              ? 'border-emerald-500/50 bg-emerald-500/10'
              : 'border-zinc-800/90 bg-zinc-900/95'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              <Scale className="h-3.5 w-3.5 text-sky-400" />
              <span>Weight</span>
            </span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                selectedDayWeightLogged
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {selectedDayWeightLogged ? (isViewingToday ? 'Today ✓' : 'Logged ✓') : 'Log'}
            </span>
          </div>
          <div className="mt-2">
            <p className="text-xl font-black tabular-nums text-white">
              {displayWeight ? displayWeight.weight.toFixed(1) : '—'}{' '}
              <span className="text-xs font-semibold text-zinc-500">lb</span>
            </p>
            <p className="mt-0.5 truncate text-[11px] text-zinc-400">
              {dayWeightEntry
                ? `Logged ${dayWeightEntry.date}`
                : displayWeight
                  ? `Last: ${displayWeight.date}`
                  : 'Tap to log morning wt'}
            </p>
          </div>
        </button>

        {/* Steps & Burn Card */}
        <button
          type="button"
          onClick={() => {
            triggerHaptic(10, hapticsEnabled);
            onOpenMovement('steps');
          }}
          className="flex flex-col justify-between rounded-2xl border border-zinc-800/90 bg-zinc-900/95 p-3.5 text-left transition active:scale-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              <Footprints className="h-3.5 w-3.5 text-emerald-400" />
              <span>Movement</span>
            </span>
            <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-emerald-300">
              {totalMovementBurn.toLocaleString()} kcal
            </span>
          </div>
          <div className="mt-2">
            <p className="text-xl font-black tabular-nums text-white">
              {todaySteps.toLocaleString()}{' '}
              <span className="text-xs font-semibold text-zinc-500">steps</span>
            </p>
            <p className="mt-0.5 truncate text-[11px] text-zinc-400">
              {workoutCaloriesBurned > 0
                ? `Steps + ${workoutCaloriesBurned} kcal workout`
                : 'Tracked separately'}
            </p>
          </div>
        </button>
      </div>
      </SortableItem>

      {/* Expandable Inline Weight Logger */}
      {showWeightEditor && (
        <SortableItem id="weight-editor">
        <form
          onSubmit={handleWeightSave}
          className="space-y-3 rounded-2xl border border-emerald-500/35 bg-zinc-900 p-3.5 shadow-lg"
        >
          <NumberStepper
            label="Morning Weight"
            unit="lb"
            value={weightDraft}
            step={0.2}
            min={70}
            max={500}
            allowDecimal
            hapticsEnabled={hapticsEnabled}
            onChange={setWeightDraft}
          />

          <input
            type="text"
            value={weightNotes}
            onChange={(e) => setWeightNotes(e.target.value)}
            placeholder="Optional note (e.g. fasted morning weigh-in)"
            className="min-h-[42px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setShowWeightEditor(false)}
              className="min-h-[46px] rounded-xl border border-zinc-700 bg-zinc-800 text-xs font-bold text-zinc-200 active:scale-95"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 text-xs font-extrabold text-zinc-950 active:scale-95"
            >
              <Check className="h-4 w-4" strokeWidth={3} />
              <span>Save Weight</span>
            </button>
          </div>
        </form>
        </SortableItem>
      )}

      {/* Quick Meals (Mini Memory) */}
      <SortableItem id="quick-meals">
      <section className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Bookmark className="h-3.5 w-3.5 text-emerald-400" />
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-300">
              Quick Meals
            </h2>
            {savedMeals.length > 0 && (
              <span className="rounded-full bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-zinc-400">
                {savedMeals.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenAddMeal('manual')}
            className="flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300 transition active:scale-95"
          >
            <Plus className="h-3 w-3" />
            <span>Create</span>
          </button>
        </div>

        {savedMeals.length === 0 ? (
          <p className="text-xs text-zinc-400">
            Save go-to meals with <span className="font-semibold text-zinc-300">Create</span> or
            tap the bookmark icon on any logged meal for 1-click reuse.
          </p>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {savedMeals.map((saved) => {
              const mult = quickMultipliers[saved.id] ?? 1;
              const scaledCal = Math.round(saved.calories * mult);
              const scaledPro = Math.round(saved.protein * mult);
              return (
                <div
                  key={saved.id}
                  className="relative flex w-[184px] shrink-0 flex-col justify-between rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5 transition hover:border-emerald-500/40"
                >
                  <button
                    type="button"
                    onClick={() => onDeleteSavedMeal(saved.id)}
                    aria-label={`Remove ${saved.name} from Quick Meals`}
                    className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                  >
                    <X className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onQuickLogSavedMeal(saved, mult);
                      if (mult !== 1) {
                        setQuickMultipliers((prev) => ({ ...prev, [saved.id]: 1 }));
                      }
                    }}
                    className="flex w-full flex-col justify-between pr-5 text-left active:scale-[0.98]"
                  >
                    <div>
                      <span className="inline-block rounded-full bg-zinc-800 px-1.5 py-0.5 text-[9px] font-bold text-zinc-400">
                        {saved.meal}
                      </span>
                      <p className="mt-1 line-clamp-2 text-xs font-bold leading-snug text-white">
                        {saved.name}
                      </p>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-1 text-[11px] font-bold tabular-nums">
                      <span className="text-zinc-300">
                        {scaledCal} <span className="text-zinc-500">kcal</span> ·{' '}
                        <span className="text-emerald-300">{scaledPro}g P</span>
                      </span>
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300">
                        <Plus className="h-3 w-3" strokeWidth={3} />
                      </span>
                    </div>
                  </button>

                  {/* Portion Multiplier Strip */}
                  <div className="mt-2 grid grid-cols-4 gap-1 border-t border-zinc-800/80 pt-1.5">
                    {QUICK_MULTIPLIERS.map((m) => {
                      const active = mult === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            triggerHaptic(6, hapticsEnabled);
                            setQuickMultipliers((prev) => ({ ...prev, [saved.id]: m }));
                          }}
                          className={`rounded-md py-0.5 text-[10px] font-extrabold tabular-nums transition ${
                            active
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : 'bg-zinc-900 text-zinc-500 hover:text-zinc-300'
                          }`}
                        >
                          {m === 0.5 ? '½×' : `${m}×`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      </SortableItem>

      {/* Explicitly Logged Workout Burns Today */}
      {todayActivities.length > 0 && (
        <SortableItem id="activity-chips">
        <div className="flex flex-wrap gap-1.5">
          {todayActivities.map((act) => (
            <button
              key={act.localId}
              type="button"
              onClick={() => onOpenMovement('workout')}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-200"
            >
              <Flame className="h-3 w-3 text-emerald-400" />
              <span>
                {act.payload.activity} {act.payload.durationMinutes}m ·{' '}
                {act.payload.caloriesBurned} kcal burned
              </span>
            </button>
          ))}
        </div>
        </SortableItem>
      )}

      {/* Per-meal copy shortcuts */}
      {onCopyMealToDate &&
        ((isViewingToday && yesterdayEntries.length > 0) ||
          (!isViewingToday && todayEntries.length > 0)) && (
          <SortableItem id="copy-shortcuts">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
              {isViewingToday ? 'Copy a meal from yesterday:' : 'Copy a meal to Today:'}
            </span>
            {isViewingToday
              ? (['Breakfast', 'Lunch', 'Dinner', 'Snack'] as MealCategory[]).map((meal) => {
                  const items = yesterdayEntries.filter((e) => e.payload.meal === meal);
                  if (items.length === 0) return null;
                  return (
                    <button
                      key={meal}
                      type="button"
                      onClick={() => {
                        triggerHaptic(8, hapticsEnabled);
                        onCopyMealToDate(yesterdayIso, meal, today);
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-[10px] font-bold text-zinc-300 transition hover:border-emerald-500/40 hover:text-emerald-300 active:scale-95"
                    >
                      <Copy className="h-2.5 w-2.5" />
                      {meal} ({items.length})
                    </button>
                  );
                })
              : (['Breakfast', 'Lunch', 'Dinner', 'Snack'] as MealCategory[]).map((meal) => {
                  const items = todayEntries.filter((e) => e.payload.meal === meal);
                  if (items.length === 0) return null;
                  return (
                    <button
                      key={meal}
                      type="button"
                      onClick={() => {
                        triggerHaptic(8, hapticsEnabled);
                        onCopyMealToDate(selectedDate, meal, today);
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 text-[10px] font-extrabold text-emerald-300 transition active:scale-95"
                    >
                      <Copy className="h-2.5 w-2.5" />
                      {meal} → Today ({items.length})
                    </button>
                  );
                })}
          </div>
          </SortableItem>
        )}

      {/* Selected Day's Food Log */}
      <SortableItem id="meals">
      {todayEntries.length === 0 ? (
        useSheetFallback && sheetDaySummary ? (
          <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/80 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
                Synced Sheet Summary ({sheetDaySummary.meals} meal
                {sheetDaySummary.meals === 1 ? '' : 's'})
              </span>
              <span className="text-xs text-zinc-400">{selectedDate}</span>
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              Individual meal cards weren&apos;t cached locally on this device, showing synced
              Google Sheets totals: {sheetDaySummary.calories.toLocaleString()} kcal ·{' '}
              {sheetDaySummary.protein}g P · {sheetDaySummary.carbs}g C · {sheetDaySummary.fat}g F.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-10 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-800/80 text-zinc-400">
              <Utensils className="h-6 w-6" />
            </div>
            <h3 className="text-base font-bold text-white">
              {isViewingToday ? 'No meals logged today' : `No meals logged for ${dateInfo.dateText}`}
            </h3>
            <p className="mt-1 max-w-xs text-xs text-zinc-400">
              Snap a photo, describe your meal, scan a barcode, or tap a Quick Meal above to log to{' '}
              {isViewingToday ? 'today' : dateInfo.dateText}.
            </p>
            {onCopyDayMeals &&
              ((isViewingToday && yesterdayEntries.length > 0) ||
                (!isViewingToday && previousDayEntries.length > 0)) && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10, hapticsEnabled);
                    if (isViewingToday) {
                      onCopyDayMeals(yesterdayIso, today);
                    } else {
                      onCopyDayMeals(previousDayIso, selectedDate);
                    }
                  }}
                  className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-extrabold text-zinc-950 transition active:scale-95"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>
                    {isViewingToday
                      ? `Copy yesterday's meals (${yesterdayEntries.length})`
                      : `Copy previous day's meals (${previousDayEntries.length})`}
                  </span>
                </button>
              )}
          </div>
        )
      ) : (
        <SortableGroup
          scope={`nutrition-meals-${selectedDate}`}
          className="gap-2.5"
          hapticsEnabled={hapticsEnabled}
        >
          {todayEntries.map((entry) => {
            const dotClass =
              entry.status === 'synced'
                ? 'bg-emerald-400'
                : entry.status === 'mock'
                  ? 'bg-sky-400'
                  : 'bg-amber-400 animate-pulse';

            const statusLabel =
              entry.status === 'synced'
                ? 'Synced'
                : entry.status === 'mock'
                  ? 'Local'
                  : 'Pending';

            return (
              <SortableItem key={entry.localId} id={entry.localId}>
              <article className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="mb-1 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-zinc-200">
                        {entry.payload.meal}
                      </span>
                      <span className="rounded-full border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] font-semibold text-zinc-400">
                        {SOURCE_LABELS[entry.payload.source]}
                      </span>
                      <span className="text-[11px] text-zinc-500">{entry.payload.time}</span>
                    </div>
                    <h3 className="text-base font-bold leading-snug text-white">
                      {entry.payload.name}
                    </h3>
                    <p className="text-xs text-zinc-400">{entry.payload.servingLabel}</p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <div className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-950 px-2 py-1">
                      <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                      <span className="text-[10px] font-semibold text-zinc-300">
                        {statusLabel}
                      </span>
                    </div>
                    {!isViewingToday ? (
                      <button
                        type="button"
                        onClick={() => onRepeatMealToday(entry)}
                        title="Log this meal onto Today"
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 text-[10px] font-extrabold text-emerald-300 transition hover:bg-emerald-500/20 active:scale-95"
                      >
                        <Plus className="h-3 w-3" strokeWidth={2.8} />
                        <span>Today</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onRepeatMealToday(entry)}
                        aria-label={`Log another serving of ${entry.payload.name}`}
                        title="Log another serving today"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-emerald-300"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {(() => {
                      const matchedSaved = savedMeals.find(
                        (m) =>
                          m.name.trim().toLowerCase() === entry.payload.name.trim().toLowerCase()
                      );
                      const isSaved = Boolean(matchedSaved);
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (matchedSaved) {
                              onDeleteSavedMeal(matchedSaved.id);
                            } else {
                              onSaveMeal({
                                name: entry.payload.name,
                                meal: entry.payload.meal,
                                calories: entry.payload.calories,
                                protein: entry.payload.protein,
                                carbs: entry.payload.carbs,
                                fat: entry.payload.fat,
                                servingLabel: entry.payload.servingLabel,
                                notes: entry.payload.notes,
                              });
                            }
                          }}
                          aria-label={
                            isSaved
                              ? `Remove ${entry.payload.name} from Quick Meals`
                              : `Save ${entry.payload.name} to Quick Meals`
                          }
                          title={
                            isSaved
                              ? 'Saved in Quick Meals (tap to remove)'
                              : 'Save to Quick Meals'
                          }
                          className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
                            isSaved
                              ? 'text-emerald-400 hover:bg-zinc-800 hover:text-rose-400'
                              : 'text-zinc-500 hover:bg-zinc-800 hover:text-emerald-300'
                          }`}
                        >
                          {isSaved ? (
                            <BookmarkCheck className="h-3.5 w-3.5" />
                          ) : (
                            <Bookmark className="h-3.5 w-3.5" />
                          )}
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => onEditEntry(entry)}
                      aria-label={`Edit ${entry.payload.name}`}
                      title="Edit meal"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-sky-300"
                    >
                      <PenLine className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteEntry(entry.localId)}
                      aria-label={`Remove ${entry.payload.name} from local log`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs font-bold tabular-nums">
                  <span className="rounded-lg bg-zinc-950 px-2.5 py-1 text-white">
                    {entry.payload.calories} kcal
                  </span>
                  <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                    P {entry.payload.protein}g
                  </span>
                  <span className="rounded-lg bg-zinc-950 px-2 py-1 text-sky-300">
                    C {entry.payload.carbs}g
                  </span>
                  <span className="rounded-lg bg-zinc-950 px-2 py-1 text-amber-300">
                    F {entry.payload.fat}g
                  </span>
                  {entry.payload.fiber !== undefined && entry.payload.fiber > 0 && (
                    <span className="rounded-lg border border-lime-500/25 bg-lime-500/10 px-2 py-1 text-lime-300">
                      Fiber {round1(entry.payload.fiber)}g
                    </span>
                  )}
                  {entry.payload.sodium !== undefined && entry.payload.sodium > 0 && (
                    <span className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-rose-300">
                      Na {Math.round(entry.payload.sodium)}mg
                    </span>
                  )}
                </div>

                {entry.payload.notes && (
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    {entry.payload.notes}
                  </p>
                )}
              </article>
              </SortableItem>
            );
          })}
        </SortableGroup>
      )}
      </SortableItem>

      {/* Workouts Logged on Selected Date */}
      <SortableItem id="workouts">
      {dayWorkouts.length > 0 ? (
        <section className="space-y-2 rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-sky-300">
              <Dumbbell className="h-3.5 w-3.5 text-sky-400" />
              <span>
                Workouts Logged ({dayWorkouts.length})
              </span>
            </span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold tabular-nums text-zinc-400">
                {dayWorkouts.reduce((s, w) => s + w.payload.sets, 0)} total sets
              </span>
              {onOpenAddExercise && (
                <button
                  type="button"
                  onClick={onOpenAddExercise}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-[10px] font-extrabold text-sky-300 transition active:scale-95"
                >
                  <Plus className="h-3 w-3" strokeWidth={2.8} />
                  <span>Add Set</span>
                </button>
              )}
            </div>
          </div>
          <SortableGroup
            scope={`nutrition-workouts-${selectedDate}`}
            className="gap-2"
            hapticsEnabled={hapticsEnabled}
          >
            {dayWorkouts.map((w) => (
              <SortableItem key={w.localId} id={w.localId}>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${getMuscleBadgeStyle(
                        w.payload.muscleGroup
                      )}`}
                    >
                      {w.payload.muscleGroup}
                    </span>
                    {w.payload.rir && (
                      <span className="text-[10px] font-bold text-emerald-300">
                        RIR {w.payload.rir}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs font-bold text-white">
                    {w.payload.exercise}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <span className="rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-extrabold tabular-nums text-zinc-200">
                    {w.payload.sets}×{w.payload.reps} @ {w.payload.weight} lb
                  </span>
                  {onEditLift && (
                    <button
                      type="button"
                      onClick={() => onEditLift(w)}
                      aria-label={`Edit ${w.payload.exercise}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-sky-300"
                    >
                      <PenLine className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {onDeleteLift && (
                    <button
                      type="button"
                      onClick={() => onDeleteLift(w.localId)}
                      aria-label={`Delete ${w.payload.exercise}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              </SortableItem>
            ))}
          </SortableGroup>
        </section>
      ) : !isViewingToday && onOpenAddExercise ? (
        <button
          type="button"
          onClick={onOpenAddExercise}
          className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/50 px-4 py-2.5 text-xs font-bold text-zinc-400 transition hover:border-sky-500/40 hover:text-sky-300 active:scale-[0.99]"
        >
          <Dumbbell className="h-3.5 w-3.5 text-sky-400" />
          <span>+ Log Workout Set for {dateInfo.dateText}</span>
        </button>
      ) : null}
      </SortableItem>
    </SortableGroup>
  );
};
