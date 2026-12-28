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
}

export interface QueueApiResponse {
  queue: QueueItem[];
  exercises: string[];
  stats?: WeeklyStatsData;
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
}

export interface LogSetPayload {
  queueId: string;
  date: string;
  muscleGroup: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
  rir: string;
  notes: string;
  avgHr?: number;
  peakHr?: number;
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

export type NutritionSource = 'photo' | 'text' | 'barcode' | 'manual';

export interface NutritionLogPayload {
  type: 'nutrition';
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
  };
  perServing: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
  } | null;
}

export interface AiNutritionEstimate {
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  servingLabel: string;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
}

/* ==================== App Settings & Navigation ==================== */

export interface AppSettings {
  apiUrl: string;
  geminiApiKey: string;
  calorieTarget: number;
  proteinTarget: number;
  defaultRestSeconds: number;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
}

export interface ToastMessage {
  id: string;
  message: string;
  variant: 'success' | 'warning' | 'info' | 'error';
}

export type ActiveTab = 'queue' | 'nutrition' | 'stats' | 'session';
