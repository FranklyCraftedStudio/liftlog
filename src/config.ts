import type { AppSettings } from './types';

export const DEFAULT_API_URL = '';

export const DEFAULT_REST_SECONDS = 90;

export const DEFAULT_CALORIE_TARGET = 2200;

export const DEFAULT_PROTEIN_TARGET = 150;

export const MEAL_CATEGORIES = ['Breakfast', 'Lunch', 'Dinner', 'Snack'] as const;

export const REST_PRESETS = [
  { label: '60s', seconds: 60 },
  { label: '90s', seconds: 90 },
  { label: '2m', seconds: 120 },
  { label: '3m', seconds: 180 },
] as const;

export const RIR_OPTIONS = ['0', '1', '2', '3+'] as const;

export const MUSCLE_GROUPS = [
  'Chest',
  'Back',
  'Shoulders',
  'Biceps',
  'Triceps',
  'Quads',
  'Hamstrings',
  'Glutes',
  'Calves',
  'Core',
  'Full Body',
  'Other',
] as const;

export const DEFAULT_SETTINGS: AppSettings = {
  apiUrl: DEFAULT_API_URL,
  geminiApiKey: '',
  usdaApiKey: '',
  calorieTarget: DEFAULT_CALORIE_TARGET,
  proteinTarget: DEFAULT_PROTEIN_TARGET,
  defaultRestSeconds: DEFAULT_REST_SECONDS,
  soundEnabled: true,
  hapticsEnabled: true,
};

export const STORAGE_KEYS = {
  settings: 'liftlog_settings_v1',
  queueCache: 'liftlog_queue_cache_v1',
  exercisesCache: 'liftlog_exercises_cache_v1',
  sessionLog: 'liftlog_session_log_v1',
  offlineQueue: 'liftlog_offline_queue_v1',
  nutritionLog: 'liftlog_nutrition_log_v1',
  offlineNutrition: 'liftlog_offline_nutrition_v1',
  savedMeals: 'liftlog_saved_meals_v1',
  customBarcodes: 'liftlog_custom_barcodes_v1',
  barcodeApiCache: 'liftlog_barcode_api_cache_v1',
  calorieDisplayMode: 'liftlog_calorie_display_mode_v1',
  librarySynced: 'liftlog_library_synced_v1',
  offlineMisc: 'liftlog_offline_misc_v1',
  deletedActivities: 'liftlog_deleted_activities_v1',
  deletedLifts: 'liftlog_deleted_lifts_v1',
  weightLog: 'liftlog_weight_log_v1',
  stepsLog: 'liftlog_steps_log_v1',
  activityBurnLog: 'liftlog_activity_burn_v1',
  statsCache: 'liftlog_stats_cache_v1',
  lastSyncAt: 'liftlog_last_sync_v1',
} as const;

export const ACTIVITY_BURN_KINDS = [
  'Weightlifting',
  'Running',
  'Incline Walk',
  'Cycling',
  'HIIT',
  'Custom',
] as const;

export const ACTIVITY_INTENSITIES = ['Light', 'Moderate', 'Vigorous'] as const;

export function calculateStepCalories(steps: number, weightLb: number): number {
  const safeSteps = Math.max(0, Math.round(steps));
  const safeWeight = weightLb > 60 && weightLb < 500 ? weightLb : 200;
  // Standard walking energy expenditure (~0.044 kcal/step at 200 lb)
  return Math.round(safeSteps * safeWeight * 0.00022);
}

export function estimateActivityCalories(
  activity: string,
  durationMinutes: number,
  intensity: 'Light' | 'Moderate' | 'Vigorous',
  weightLb: number
): number {
  const mins = Math.max(0, durationMinutes);
  const weightKg = (weightLb > 60 && weightLb < 500 ? weightLb : 200) * 0.453592;

  const baseMetByKind: Record<string, Record<'Light' | 'Moderate' | 'Vigorous', number>> = {
    Weightlifting: { Light: 3.5, Moderate: 4.5, Vigorous: 6.0 },
    Running: { Light: 7.5, Moderate: 9.5, Vigorous: 11.5 },
    'Incline Walk': { Light: 3.5, Moderate: 4.8, Vigorous: 6.2 },
    Cycling: { Light: 5.0, Moderate: 7.0, Vigorous: 9.5 },
    HIIT: { Light: 6.0, Moderate: 8.0, Vigorous: 10.0 },
    Custom: { Light: 3.5, Moderate: 5.0, Vigorous: 7.0 },
  };

  const met = baseMetByKind[activity]?.[intensity] ?? 5.0;
  return Math.round(met * weightKg * (mins / 60));
}

export const MOCK_EXERCISES: string[] = [
  'Leg Press (Work Gym)',
  'Pec Fly (Machine)',
  'Seated Leg Curl (Work Gym)',
  'Leg Extension (Work Gym)',
  'Back Extension Machine',
  'Low Pull (Technogym)',
  'Overhead Cable Triceps Extension (Work Gym)',
  'Lateral Raises (Work Gym)',
  'Dumbbell Chest Press',
  'Dumbbell Back Row',
  'Face-Away Bayesian Curl (Dual Cable — Work Gym)',
  'Lat Pulldown (Work Gym)',
];

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatHeaderDate(date = new Date()): string {
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function inferMuscleGroup(exerciseName: string): string {
  const lower = exerciseName.toLowerCase();
  if (/(curl|bicep|bayesian|hammer|preacher)/.test(lower) && !/leg curl/.test(lower)) {
    return 'Biceps';
  }
  if (/(tricep|pushdown|skull|dip|extension.*cable|overhead.*tricep)/.test(lower)) {
    return 'Triceps';
  }
  if (/(chest|pec|bench|incline press|fly)/.test(lower)) {
    return 'Chest';
  }
  if (/(lat |pulldown|pull-up|pullup|row|low pull|back extension|pullover)/.test(lower)) {
    return 'Back';
  }
  if (/(lateral raise|shoulder|ohp|overhead press|delt|face pull|shrug)/.test(lower)) {
    return 'Shoulders';
  }
  if (/(leg curl|hamstring|rdl|romanian|stiff leg)/.test(lower)) {
    return 'Hamstrings';
  }
  if (/(leg press|leg extension|squat|lunge|hack|quad|split squat)/.test(lower)) {
    return 'Quads';
  }
  if (/(glute|hip thrust|kickback|abductor)/.test(lower)) {
    return 'Glutes';
  }
  if (/(calf|calves)/.test(lower)) {
    return 'Calves';
  }
  if (/(ab|crunch|plank|core|hanging leg)/.test(lower)) {
    return 'Core';
  }
  return 'Other';
}

export function getMuscleBadgeStyle(muscleGroup: string): string {
  const key = muscleGroup.trim().toLowerCase();
  switch (key) {
    case 'chest':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    case 'back':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'shoulders':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'biceps':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'triceps':
      return 'bg-teal-500/15 text-teal-300 border-teal-500/30';
    case 'quads':
      return 'bg-violet-500/15 text-violet-300 border-violet-500/30';
    case 'hamstrings':
      return 'bg-purple-500/15 text-purple-300 border-purple-500/30';
    case 'glutes':
      return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30';
    case 'calves':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    case 'core':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/30';
    default:
      return 'bg-zinc-700/40 text-zinc-200 border-zinc-600/50';
  }
}
