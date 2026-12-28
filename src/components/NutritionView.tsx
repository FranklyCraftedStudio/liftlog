import React, { useEffect, useState } from 'react';
import {
  Barcode,
  Bookmark,
  BookmarkCheck,
  Camera,
  Check,
  CloudUpload,
  Dumbbell,
  Flame,
  Footprints,
  PenLine,
  Plus,
  Scale,
  Sparkles,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { getTodayISO } from '../config';
import type {
  ActivityBurnEntry,
  NutritionLogEntry,
  NutritionSource,
  SavedMeal,
  WeightLogEntry,
} from '../types';
import { triggerHaptic } from '../utils/feedback';
import type { AddMealInitialMode } from './AddMealSheet';
import { NumberStepper } from './NumberStepper';

interface NutritionViewProps {
  entries: NutritionLogEntry[];
  savedMeals: SavedMeal[];
  calorieTarget: number;
  proteinTarget: number;
  pendingCount: number;
  isRetrying: boolean;
  latestWeight: WeightLogEntry | null;
  todayWeightLogged: boolean;
  todaySteps: number;
  stepCaloriesBurned: number;
  todayActivities: ActivityBurnEntry[];
  hapticsEnabled: boolean;
  onOpenAddMeal: (mode: AddMealInitialMode) => void;
  onOpenMovement: (section: 'steps' | 'workout') => void;
  onLogWeight: (weight: number, notes: string) => void;
  onRetryOffline: () => void;
  onDeleteEntry: (localId: string) => void;
  onQuickLogSavedMeal: (saved: SavedMeal) => void;
  onSaveMeal: (mealData: Omit<SavedMeal, 'id' | 'createdAt' | 'useCount'>) => void;
  onDeleteSavedMeal: (id: string) => void;
}

const SOURCE_LABELS: Record<NutritionSource, string> = {
  photo: 'Photo AI',
  text: 'AI Estimate',
  barcode: 'Barcode',
  manual: 'Manual',
  saved: 'Quick Meal',
};

export const NutritionView: React.FC<NutritionViewProps> = ({
  entries,
  savedMeals,
  calorieTarget,
  proteinTarget,
  pendingCount,
  isRetrying,
  latestWeight,
  todayWeightLogged,
  todaySteps,
  stepCaloriesBurned,
  todayActivities,
  hapticsEnabled,
  onOpenAddMeal,
  onOpenMovement,
  onLogWeight,
  onRetryOffline,
  onDeleteEntry,
  onQuickLogSavedMeal,
  onSaveMeal,
  onDeleteSavedMeal,
}) => {
  const today = getTodayISO();
  const todayEntries = entries.filter((e) => e.payload.date === today);

  const [showWeightEditor, setShowWeightEditor] = useState(false);
  const [weightDraft, setWeightDraft] = useState<number>(latestWeight?.weight ?? 202.5);
  const [weightNotes, setWeightNotes] = useState('');

  useEffect(() => {
    if (!showWeightEditor && latestWeight?.weight) {
      setWeightDraft(latestWeight.weight);
    }
  }, [latestWeight?.weight, showWeightEditor]);

  const totals = todayEntries.reduce(
    (acc, e) => ({
      calories: acc.calories + e.payload.calories,
      protein: acc.protein + e.payload.protein,
      carbs: acc.carbs + e.payload.carbs,
      fat: acc.fat + e.payload.fat,
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );

  // Only count explicitly approved workout burns + daily step movement
  const approvedWorkoutBurn = todayActivities.reduce(
    (sum, a) => (a.payload.countInBudget ? sum + a.payload.caloriesBurned : sum),
    0
  );
  const totalMovementBurn = stepCaloriesBurned + approvedWorkoutBurn;
  const effectiveGoal = calorieTarget + totalMovementBurn;
  const calRemaining = effectiveGoal - totals.calories;

  const ringPct = Math.min(1, totals.calories / Math.max(1, effectiveGoal));
  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - ringPct);

  const proPct = Math.min(100, Math.round((totals.protein / Math.max(1, proteinTarget)) * 100));

  const handleWeightSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (weightDraft <= 0) return;
    onLogWeight(Math.round(weightDraft * 10) / 10, weightNotes.trim());
    setWeightNotes('');
    setShowWeightEditor(false);
  };

  return (
    <div className="space-y-3.5">
      {/* Pending Offline Sync Banner */}
      {pendingCount > 0 && (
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
      )}

      {/* BitePal-inspired Hero Calorie Ring & Macro Dashboard */}
      <section className="rounded-3xl border border-zinc-800/90 bg-gradient-to-b from-zinc-900 to-zinc-900/90 p-4 shadow-xl shadow-black/40">
        <div className="flex items-center gap-4">
          {/* Circular Calorie Budget Ring */}
          <div className="relative flex h-[112px] w-[112px] shrink-0 items-center justify-center">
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
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span
                className={`text-xl font-black leading-none tabular-nums ${
                  calRemaining < 0 ? 'text-amber-300' : 'text-white'
                }`}
              >
                {Math.abs(calRemaining).toLocaleString()}
              </span>
              <span className="mt-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                {calRemaining >= 0 ? 'kcal left' : 'kcal over'}
              </span>
            </div>
          </div>

          {/* Right Equation & Protein Goal */}
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-xl bg-zinc-950/80 px-1.5 py-1.5">
                <p className="text-[9px] font-bold uppercase text-zinc-500">Goal</p>
                <p className="text-xs font-extrabold tabular-nums text-zinc-200">
                  {calorieTarget.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl bg-zinc-950/80 px-1.5 py-1.5">
                <p className="text-[9px] font-bold uppercase text-zinc-500">Food</p>
                <p className="text-xs font-extrabold tabular-nums text-white">
                  {totals.calories.toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenMovement('steps')}
                className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-1.5 transition active:scale-95"
              >
                <p className="text-[9px] font-bold uppercase text-emerald-400">Burn</p>
                <p className="text-xs font-extrabold tabular-nums text-emerald-300">
                  +{totalMovementBurn}
                </p>
              </button>
            </div>

            {/* Protein Bar */}
            <div>
              <div className="mb-1 flex items-baseline justify-between">
                <span className="text-[11px] font-bold text-emerald-400">Protein</span>
                <span className="text-xs font-extrabold tabular-nums text-emerald-300">
                  {totals.protein}g{' '}
                  <span className="font-semibold text-zinc-500">/ {proteinTarget}g</span>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${proPct}%` }}
                />
              </div>
            </div>

            {/* Carbs & Fat mini strip */}
            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums text-zinc-400">
              <span>
                Carbs <strong className="text-sky-300">{totals.carbs}g</strong>
              </span>
              <span>
                Fat <strong className="text-amber-300">{totals.fat}g</strong>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Weight Log + Steps & Movement Burn Row */}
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
                todayWeightLogged
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {todayWeightLogged ? 'Today ✓' : 'Log'}
            </span>
          </div>
          <div className="mt-2">
            <p className="text-xl font-black tabular-nums text-white">
              {latestWeight ? latestWeight.weight.toFixed(1) : '—'}{' '}
              <span className="text-xs font-semibold text-zinc-500">lb</span>
            </p>
            <p className="mt-0.5 truncate text-[11px] text-zinc-400">
              {latestWeight ? `Last: ${latestWeight.date}` : 'Tap to log morning wt'}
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
              +{totalMovementBurn} kcal
            </span>
          </div>
          <div className="mt-2">
            <p className="text-xl font-black tabular-nums text-white">
              {todaySteps.toLocaleString()}{' '}
              <span className="text-xs font-semibold text-zinc-500">steps</span>
            </p>
            <p className="mt-0.5 truncate text-[11px] text-zinc-400">
              {approvedWorkoutBurn > 0
                ? `Steps + ${approvedWorkoutBurn} kcal workout`
                : 'Tap for steps or burn'}
            </p>
          </div>
        </button>
      </div>

      {/* Expandable Inline Weight Logger */}
      {showWeightEditor && (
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
      )}

      {/* Quick Food & Workout Burn Launcher Bar */}
      <div className="grid grid-cols-5 gap-1.5">
        <button
          type="button"
          onClick={() => onOpenAddMeal('photo')}
          className="flex min-h-[62px] flex-col items-center justify-center gap-1 rounded-2xl border border-emerald-500/35 bg-emerald-500/15 px-1 text-emerald-200 transition active:scale-95"
        >
          <Camera className="h-4 w-4 text-emerald-400" />
          <span className="text-[10px] font-extrabold">Photo</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenAddMeal('text')}
          className="flex min-h-[62px] flex-col items-center justify-center gap-1 rounded-2xl border border-zinc-800 bg-zinc-900 px-1 text-zinc-100 transition active:scale-95"
        >
          <Sparkles className="h-4 w-4 text-sky-400" />
          <span className="text-[10px] font-extrabold">Describe</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenAddMeal('barcode')}
          className="flex min-h-[62px] flex-col items-center justify-center gap-1 rounded-2xl border border-zinc-800 bg-zinc-900 px-1 text-zinc-100 transition active:scale-95"
        >
          <Barcode className="h-4 w-4 text-amber-400" />
          <span className="text-[10px] font-extrabold">Barcode</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenAddMeal('manual')}
          className="flex min-h-[62px] flex-col items-center justify-center gap-1 rounded-2xl border border-zinc-800 bg-zinc-900 px-1 text-zinc-100 transition active:scale-95"
        >
          <PenLine className="h-4 w-4 text-zinc-400" />
          <span className="text-[10px] font-extrabold">Manual</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenMovement('workout')}
          className="flex min-h-[62px] flex-col items-center justify-center gap-1 rounded-2xl border border-zinc-800 bg-zinc-900 px-1 text-zinc-100 transition active:scale-95"
        >
          <Dumbbell className="h-4 w-4 text-rose-400" />
          <span className="text-[10px] font-extrabold">Burn</span>
        </button>
      </div>

      {/* Quick Meals (Mini Memory) */}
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
            {savedMeals.map((saved) => (
              <div
                key={saved.id}
                className="relative flex w-[168px] shrink-0 flex-col justify-between rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5 transition hover:border-emerald-500/40"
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
                  onClick={() => onQuickLogSavedMeal(saved)}
                  className="flex h-full w-full flex-col justify-between pr-5 text-left active:scale-[0.98]"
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
                      {saved.calories} <span className="text-zinc-500">kcal</span> ·{' '}
                      <span className="text-emerald-300">{saved.protein}g P</span>
                    </span>
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300">
                      <Plus className="h-3 w-3" strokeWidth={3} />
                    </span>
                  </div>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Explicitly Logged Workout Burns Today */}
      {todayActivities.length > 0 && (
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
                {act.payload.activity} {act.payload.durationMinutes}m · +
                {act.payload.caloriesBurned} kcal
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Today's Food Log */}
      {todayEntries.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-10 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-800/80 text-zinc-400">
            <Utensils className="h-6 w-6" />
          </div>
          <h3 className="text-base font-bold text-white">No meals logged today</h3>
          <p className="mt-1 max-w-xs text-xs text-zinc-400">
            Snap a photo, describe your meal, or scan a barcode above to start filling your calorie
            ring.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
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
                  ? 'Mock'
                  : 'Pending';

            return (
              <article
                key={entry.localId}
                className="rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-3.5"
              >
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
                    {(() => {
                      const isSaved = savedMeals.some(
                        (m) => m.name.trim().toLowerCase() === entry.payload.name.trim().toLowerCase()
                      );
                      return (
                        <button
                          type="button"
                          onClick={() =>
                            onSaveMeal({
                              name: entry.payload.name,
                              meal: entry.payload.meal,
                              calories: entry.payload.calories,
                              protein: entry.payload.protein,
                              carbs: entry.payload.carbs,
                              fat: entry.payload.fat,
                              servingLabel: entry.payload.servingLabel,
                              notes: entry.payload.notes,
                            })
                          }
                          aria-label={
                            isSaved
                              ? `${entry.payload.name} saved in Quick Meals`
                              : `Save ${entry.payload.name} to Quick Meals`
                          }
                          title={isSaved ? 'Saved in Quick Meals' : 'Save to Quick Meals'}
                          className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
                            isSaved
                              ? 'text-emerald-400 hover:bg-zinc-800'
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
                </div>

                {entry.payload.notes && (
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    {entry.payload.notes}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
