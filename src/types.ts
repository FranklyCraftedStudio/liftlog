export type WeightUnit = 'lb' | 'kg';

export interface QueueItem {
  row?: number;
  id: string;
  date: string;
  muscleGroup: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
  notes?: string;
  supersetGroup?: string;
}

export interface CompletedSetRecord {
  weight: number;
  reps: number;
  isWarmup?: boolean;
}

export interface QueueCardDraft {
  weight: number;
  reps: number;
  sets: number;
  unit: WeightUnit;
  rir: string;
  notes: string;
  completedSets: CompletedSetRecord[];
  updatedAt: string;
}

export interface ExercisePreference {
  restSeconds?: number;
  unit?: WeightUnit;
}

export interface WorkoutTemplateItem {
  muscleGroup: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
  notes?: string;
}

export interface WorkoutTemplate {
  id: string;
  name: string;
  isBuiltIn?: boolean;
  createdAt: string;
  items: WorkoutTemplateItem[];
}

export interface SheetMultiDayHistory {
  meals?: Array<{
    row?: number;
    entryId: string;
    date: string;
    time: string;
    meal: string;
    name: string;
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    servingLabel: string;
    source: string;
    notes: string;
    fiber?: number;
    sodium?: number;
  }>;
  lifts?: Array<{
    tab: string;
    row: number;
    date: string;
    muscleGroup: string;
    exercise: string;
    sets: number;
    reps: number;
    weight: number;
    rir: string;
    notes: string;
  }>;
  weights?: Array<{
    tab?: string;
    date: string;
    weight: number;
    notes?: string;
  }>;
  steps?: Array<{
    date: string;
    steps: number;
    caloriesBurned: number;
  }>;
  activities?: Array<{
    row?: number;
    entryId: string;
    date: string;
    activity: string;
    durationMinutes: number;
    caloriesBurned: number;
    source: string;
    notes?: string;
  }>;
  medications?: MedicationHistoryRow[];
}

export interface MedicationHistoryRow {
  row?: number;
  entryId: string;
  date: string;
  time: string;
  medication: string;
  doseMg: number;
  site: string;
  sideEffects: string;
  foodNoise: number;
  notes: string;
}

export interface QueueApiResponse {
  schemaVersion?: number;
  queue: QueueItem[];
  exercises: string[];
  stats?: WeeklyStatsData;
  savedMeals?: SavedMeal[];
  customBarcodes?: Record<string, BarcodeProduct>;
  targets?: {
    calorieTarget: number;
    proteinTarget: number;
  };
  history?: SheetMultiDayHistory;
  medications?: MedicationHistoryRow[];
}

export interface WeeklySummaryRow {
  week: string;
  retaDose: string;
  avgWeight: string;
  liftingDays: number;
  totalSets: number;
  totalVolume: number;
  runningSessions: number;
  totalMiles: number;
  notes?: string;
}

export interface PersonalRecordRow {
  exercise: string;
  muscleGroup: string;
  bestWeight: string;
  setsReps: string;
  dateAchieved: string;
}

export interface DailyNutritionStat {
  date: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  meals: number;
}

export interface WeeklyStatsData {
  generatedAt: string;
  currentWeekTab: string;
  totals: {
    exercisesLogged: number;
    liftingDays: number;
    cardioSessions: number;
    currentRetaDose: string;
    proteinTarget: number;
  };
  weeks: WeeklySummaryRow[];
  prs: PersonalRecordRow[];
  dailyNutrition: DailyNutritionStat[];
  latestWeight?: { date: string; weight: number } | null;
  todaySteps?: { date: string; steps: number; caloriesBurned: number } | null;
  todayActivities?: Array<{
    entryId?: string;
    row?: number;
    date: string;
    activity: string;
    durationMinutes: number;
    caloriesBurned: number;
    source: string;
  }>;
}

export interface LogSetPayload {
  entryId?: string;
  queueId: string;
  date: string;
  muscleGroup: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
  rir: string;
  notes: string;
  isRetry?: boolean;
}

export interface LogSetResponse {
  ok: boolean;
  tab?: string;
  row?: number;
  error?: string;
}

export type SyncStatus = 'synced' | 'mock' | 'pending';

export interface SessionLogEntry {
  localId: string;
  loggedAt: string;
  payload: LogSetPayload;
  status: SyncStatus;
  tab?: string;
  row?: number;
  lastError?: string;
}

export interface OfflineQueueEntry {
  localId: string;
  queuedAt: string;
  payload: LogSetPayload;
}

/* ==================== Nutrition Types ==================== */

export type MealCategory = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack';

export type NutritionSource = 'photo' | 'text' | 'barcode' | 'manual' | 'saved';

export interface SavedMealIngredient {
  id: string;
  name: string;
  barcode?: string;
  scaleUnit: 'servings' | 'grams';
  servingsCount: number;
  gramsCount: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  servingLabel: string;
  approxGrams: number;
  product?: BarcodeProduct;
}

export interface SavedMeal {
  id: string;
  name: string;
  meal: MealCategory;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  servingLabel: string;
  notes: string;
  ingredients?: SavedMealIngredient[];
  createdAt: string;
  lastUsedAt?: string;
  useCount: number;
}

export interface NutritionLogPayload {
  type: 'nutrition';
  entryId?: string;
  date: string;
  time: string;
  meal: MealCategory;
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  servingLabel: string;
  source: NutritionSource;
  barcode?: string;
  notes: string;
  fiber?: number;
  sodium?: number;
}

export interface NutritionLogEntry {
  localId: string;
  loggedAt: string;
  payload: NutritionLogPayload;
  status: SyncStatus;
  tab?: string;
  row?: number;
  lastError?: string;
}

export interface OfflineNutritionEntry {
  localId: string;
  queuedAt: string;
  payload: NutritionLogPayload;
}

/* ==================== Weight & Steps Types ==================== */

export interface WeightLogPayload {
  type: 'weight';
  date: string;
  weight: number;
  notes: string;
}

export interface WeightLogEntry {
  date: string;
  weight: number;
  notes?: string;
  loggedAt: string;
  status: SyncStatus;
  tab?: string;
}

export interface StepsLogPayload {
  type: 'steps';
  date: string;
  steps: number;
  caloriesBurned: number;
  weightUsed: number;
  source: 'manual' | 'health_sync';
}

export interface StepsLogEntry {
  date: string;
  steps: number;
  caloriesBurned: number;
  updatedAt: string;
  status: SyncStatus;
}

export type ActivityBurnKind =
  | 'Weightlifting'
  | 'Running'
  | 'Incline Walk'
  | 'Cycling'
  | 'HIIT'
  | 'Custom';

export type ActivityIntensity = 'Light' | 'Moderate' | 'Vigorous';

export interface ActivityBurnPayload {
  type: 'activity';
  entryId?: string;
  date: string;
  activity: ActivityBurnKind;
  durationMinutes: number;
  intensity: ActivityIntensity;
  caloriesBurned: number;
  weightUsed: number;
  source: 'manual' | 'ai';
  notes: string;
}

export interface ActivityBurnEntry {
  localId: string;
  loggedAt: string;
  payload: ActivityBurnPayload;
  status: SyncStatus;
  row?: number;
  lastError?: string;
}

export interface NutritionUpdatePayload {
  type: 'update_nutrition';
  entryId: string;
  row?: number;
  previousDate?: string;
  previousName?: string;
  previousCalories?: number;
  meal: NutritionLogPayload;
}

export interface NutritionDeletePayload {
  type: 'delete_nutrition';
  entryId: string;
  row?: number;
  date: string;
  name: string;
  calories: number;
  time?: string;
}

export interface ActivityDeletePayload {
  type: 'delete_activity';
  entryId: string;
  row?: number;
  date: string;
  activity: string;
  durationMinutes: number;
  caloriesBurned: number;
}

export interface SetUpdatePayload {
  type: 'update_set';
  entryId: string;
  tab?: string;
  row?: number;
  previousDate: string;
  previousExercise: string;
  previousSets?: number;
  previousReps?: number;
  previousWeight?: number;
  set: LogSetPayload;
}

export interface SetDeletePayload {
  type: 'delete_set';
  entryId: string;
  tab?: string;
  row?: number;
  date: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
}

/* ==================== Medication / GLP-1 Types ==================== */

export interface MedicationLogPayload {
  type: 'medication';
  entryId?: string;
  date: string;
  time: string;
  medication: string;
  doseMg: number;
  site: string;
  sideEffects: string[];
  /** 1 = quiet, 10 = constant food thoughts */
  foodNoise: number;
  notes: string;
}

export interface MedicationLogEntry {
  localId: string;
  loggedAt: string;
  payload: MedicationLogPayload;
  status: SyncStatus;
  tab?: string;
  row?: number;
  lastError?: string;
}

export interface MedicationDeletePayload {
  type: 'delete_medication';
  entryId: string;
  row?: number;
  date: string;
  medication: string;
  doseMg: number;
}

export interface SyncLibraryPayload {
  type: 'sync_library';
  savedMeals: SavedMeal[];
  customBarcodes: Record<string, BarcodeProduct>;
  targets?: {
    calorieTarget: number;
    proteinTarget: number;
  };
}

export interface SyncActiveQueuePayload {
  type: 'sync_queue';
  queue: QueueItem[];
}

export type MiscSyncPayload =
  | WeightLogPayload
  | StepsLogPayload
  | ActivityBurnPayload
  | MedicationLogPayload
  | MedicationDeletePayload
  | NutritionUpdatePayload
  | NutritionDeletePayload
  | ActivityDeletePayload
  | SetUpdatePayload
  | SetDeletePayload
  | SyncLibraryPayload
  | SyncActiveQueuePayload;

export interface OfflineMiscEntry {
  id: string;
  localId?: string;
  queuedAt: string;
  payload: MiscSyncPayload;
}

export interface LiftLogBackupData {
  version: 1 | 2 | 3 | 4;
  exportedAt: string;
  savedMeals: SavedMeal[];
  customBarcodes: Record<string, BarcodeProduct>;
  calorieTarget?: number;
  proteinTarget?: number;
  defaultBodyWeightLb?: number;
  defaultRestSeconds?: number;
  soundEnabled?: boolean;
  hapticsEnabled?: boolean;
  showMedicationTracking?: boolean;
  waterTargetOz?: number;
  fiberTargetG?: number;
  sodiumLimitMg?: number;
  nutritionLog?: NutritionLogEntry[];
  sessionLog?: SessionLogEntry[];
  weightLog?: WeightLogEntry[];
  stepsByDate?: Record<string, StepsLogEntry>;
  activityBurnLog?: ActivityBurnEntry[];
  workoutTemplates?: WorkoutTemplate[];
  exercisePrefs?: Record<string, ExercisePreference>;
  medicationLog?: MedicationLogEntry[];
  waterByDate?: Record<string, number>;
}

export interface BarcodeProduct {
  barcode: string;
  name: string;
  brand?: string;
  servingSizeLabel: string;
  servingGrams: number | null;
  per100g: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber?: number;
  };
  perServing: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber?: number;
  } | null;
  dataSource?: 'custom' | 'usda' | 'openfoodfacts' | 'ai_web';
  isCustom?: boolean;
  missingNutrition?: boolean;
  usdaRateLimited?: boolean;
}

export interface AiNutritionEstimate {
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  servingLabel: string;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
}

/* ==================== App Settings & Navigation ==================== */

export type FitnessGoal = 'cut' | 'maintain' | 'bulk';

export interface AppSettings {
  apiUrl: string;
  apiSecret?: string;
  geminiApiKey: string;
  usdaApiKey?: string;
  calorieTarget: number;
  proteinTarget: number;
  defaultBodyWeightLb?: number;
  defaultRestSeconds: number;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  showMedicationTracking?: boolean;
  waterTargetOz?: number;
  fiberTargetG?: number;
  sodiumLimitMg?: number;
  medicationName?: string;
  medicationCadenceDays?: number;
  fitnessGoal?: FitnessGoal;
  onboardingCompleted?: boolean;
  streakCarryoverDays?: number;
  streakCarryoverEndDate?: string;
}

export interface ToastMessage {
  id: string;
  message: string;
  variant: 'success' | 'warning' | 'info' | 'error';
}

export type ActiveTab = 'queue' | 'nutrition' | 'stats' | 'session';
