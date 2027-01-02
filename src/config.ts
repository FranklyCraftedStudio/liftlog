import type { AppSettings, WorkoutTemplate } from './types.ts';
import { formatHeaderDate, getTodayISO } from './utils/date.ts';

export { formatHeaderDate, getTodayISO };

export const DEFAULT_API_URL = '';

export const DEFAULT_REST_SECONDS = 90;

export const DEFAULT_CALORIE_TARGET = 2200;

export const DEFAULT_PROTEIN_TARGET = 150;

export const DEFAULT_BODY_WEIGHT_LB = 180;

export const DEFAULT_WATER_TARGET_OZ = 100;

export const DEFAULT_FIBER_TARGET_G = 30;

export const DEFAULT_SODIUM_LIMIT_MG = 2300;

export const DEFAULT_MEDICATION_NAME = 'Retatrutide';

export const DEFAULT_MEDICATION_CADENCE_DAYS = 7;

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
  apiSecret: '',
  geminiApiKey: '',
  usdaApiKey: '',
  calorieTarget: DEFAULT_CALORIE_TARGET,
  proteinTarget: DEFAULT_PROTEIN_TARGET,
  defaultBodyWeightLb: DEFAULT_BODY_WEIGHT_LB,
  defaultRestSeconds: DEFAULT_REST_SECONDS,
  soundEnabled: true,
  hapticsEnabled: true,
  showMedicationTracking: false,
  waterTargetOz: DEFAULT_WATER_TARGET_OZ,
  fiberTargetG: DEFAULT_FIBER_TARGET_G,
  sodiumLimitMg: DEFAULT_SODIUM_LIMIT_MG,
  medicationName: DEFAULT_MEDICATION_NAME,
  medicationCadenceDays: DEFAULT_MEDICATION_CADENCE_DAYS,
  fitnessGoal: 'maintain',
  onboardingCompleted: false,
};

export const STORAGE_KEYS = {
  settings: 'liftlog_settings_v1',
  queueCache: 'liftlog_queue_cache_v1',
  queueDrafts: 'liftlog_queue_drafts_v1',
  exercisePrefs: 'liftlog_exercise_prefs_v1',
  workoutTemplates: 'liftlog_workout_templates_v1',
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
  medicationLog: 'liftlog_medication_log_v1',
  deletedMedicationImports: 'liftlog_deleted_med_imports_v1',
  waterByDate: 'liftlog_water_by_date_v1',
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
  const safeSteps = Number.isFinite(steps) ? Math.max(0, Math.round(steps)) : 0;
  const safeWeight = Number.isFinite(weightLb) && weightLb > 60 && weightLb < 500 ? weightLb : DEFAULT_BODY_WEIGHT_LB;
  // Standard walking energy expenditure (~0.04 kcal/step at 180 lb)
  return Math.round(safeSteps * safeWeight * 0.00022);
}

export function estimateActivityCalories(
  activity: string,
  durationMinutes: number,
  intensity: 'Light' | 'Moderate' | 'Vigorous',
  weightLb: number
): number {
  const mins = Number.isFinite(durationMinutes) ? Math.max(0, durationMinutes) : 0;
  const weightKg =
    (Number.isFinite(weightLb) && weightLb > 60 && weightLb < 500 ? weightLb : DEFAULT_BODY_WEIGHT_LB) * 0.453592;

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
  'Leg Press',
  'Pec Fly (Machine)',
  'Seated Leg Curl',
  'Leg Extension',
  'Back Extension Machine',
  'Seated Cable Row',
  'Overhead Cable Triceps Extension',
  'Lateral Raises',
  'Dumbbell Chest Press',
  'Dumbbell Back Row',
  'Cable Bicep Curl',
  'Lat Pulldown',
  'Incline Dumbbell Press',
  'Romanian Deadlift',
  'Overhead Shoulder Press',
  'Standing Calf Raise',
];

export const BUILTIN_WORKOUT_TEMPLATES: WorkoutTemplate[] = [
  {
    id: 'builtin-push',
    name: 'Push Day (Chest · Shoulders · Triceps)',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { muscleGroup: 'Chest', exercise: 'Dumbbell Chest Press', sets: 3, reps: 8, weight: 70 },
      { muscleGroup: 'Chest', exercise: 'Pec Fly (Machine)', sets: 3, reps: 12, weight: 130 },
      { muscleGroup: 'Shoulders', exercise: 'Overhead Shoulder Press', sets: 3, reps: 8, weight: 95 },
      { muscleGroup: 'Shoulders', exercise: 'Lateral Raises', sets: 3, reps: 15, weight: 25 },
      {
        muscleGroup: 'Triceps',
        exercise: 'Overhead Cable Triceps Extension',
        sets: 3,
        reps: 12,
        weight: 55,
      },
    ],
  },
  {
    id: 'builtin-pull',
    name: 'Pull Day (Back · Rear Delts · Biceps)',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { muscleGroup: 'Back', exercise: 'Lat Pulldown', sets: 3, reps: 10, weight: 140 },
      { muscleGroup: 'Back', exercise: 'Seated Cable Row', sets: 3, reps: 10, weight: 140 },
      { muscleGroup: 'Back', exercise: 'Dumbbell Back Row', sets: 3, reps: 10, weight: 65 },
      { muscleGroup: 'Shoulders', exercise: 'Cable Face Pull', sets: 3, reps: 15, weight: 50 },
      {
        muscleGroup: 'Biceps',
        exercise: 'Cable Bicep Curl',
        sets: 3,
        reps: 12,
        weight: 30,
      },
    ],
  },
  {
    id: 'builtin-legs',
    name: 'Leg Day (Quads · Hamstrings · Calves)',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { muscleGroup: 'Quads', exercise: 'Leg Press', sets: 3, reps: 10, weight: 270 },
      { muscleGroup: 'Hamstrings', exercise: 'Seated Leg Curl', sets: 3, reps: 12, weight: 120 },
      { muscleGroup: 'Quads', exercise: 'Leg Extension', sets: 3, reps: 12, weight: 130 },
      { muscleGroup: 'Back', exercise: 'Back Extension Machine', sets: 3, reps: 12, weight: 150 },
      { muscleGroup: 'Calves', exercise: 'Standing Calf Raise', sets: 3, reps: 15, weight: 135 },
    ],
  },
  {
    id: 'builtin-upper',
    name: 'Upper Body Hypertrophy',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    items: [
      { muscleGroup: 'Chest', exercise: 'Dumbbell Chest Press', sets: 3, reps: 10, weight: 70 },
      { muscleGroup: 'Back', exercise: 'Lat Pulldown', sets: 3, reps: 10, weight: 140 },
      { muscleGroup: 'Back', exercise: 'Seated Cable Row', sets: 3, reps: 10, weight: 140 },
      { muscleGroup: 'Shoulders', exercise: 'Lateral Raises', sets: 3, reps: 15, weight: 25 },
      { muscleGroup: 'Triceps', exercise: 'Overhead Cable Triceps Extension', sets: 3, reps: 12, weight: 55 },
      { muscleGroup: 'Biceps', exercise: 'Cable Bicep Curl', sets: 3, reps: 12, weight: 30 },
    ],
  },
];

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
