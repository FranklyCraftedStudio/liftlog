import {
  DEFAULT_FIBER_TARGET_G,
  DEFAULT_MEDICATION_CADENCE_DAYS,
  DEFAULT_MEDICATION_NAME,
  DEFAULT_SETTINGS,
  DEFAULT_SODIUM_LIMIT_MG,
  DEFAULT_WATER_TARGET_OZ,
  MOCK_EXERCISES,
  STORAGE_KEYS,
} from '../config.ts';
import type {
  ActivityBurnEntry,
  AppSettings,
  BarcodeProduct,
  ExercisePreference,
  MedicationLogEntry,
  NutritionLogEntry,
  OfflineMiscEntry,
  OfflineNutritionEntry,
  OfflineQueueEntry,
  QueueCardDraft,
  QueueItem,
  SavedMeal,
  SessionLogEntry,
  StepsLogEntry,
  WeeklyStatsData,
  WeightLogEntry,
  WorkoutTemplate,
} from '../types.ts';

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function pruneOldSyncedEntries(): void {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 180);
  const cutoffIso = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(cutoff.getDate()).padStart(2, '0')}`;

  try {
    const rawMeals = localStorage.getItem(STORAGE_KEYS.nutritionLog);
    if (rawMeals) {
      const parsed = JSON.parse(rawMeals) as NutritionLogEntry[];
      if (Array.isArray(parsed)) {
        const kept = parsed.filter(
          (e) => e.status !== 'synced' || (e.payload?.date ?? '') >= cutoffIso
        );
        if (kept.length < parsed.length) {
          localStorage.setItem(STORAGE_KEYS.nutritionLog, JSON.stringify(kept));
        }
      }
    }
  } catch {
    // Ignore pruning failures
  }

  try {
    const rawLifts = localStorage.getItem(STORAGE_KEYS.sessionLog);
    if (rawLifts) {
      const parsed = JSON.parse(rawLifts) as SessionLogEntry[];
      if (Array.isArray(parsed)) {
        const kept = parsed.filter(
          (e) => e.status !== 'synced' || (e.payload?.date ?? '') >= cutoffIso
        );
        if (kept.length < parsed.length) {
          localStorage.setItem(STORAGE_KEYS.sessionLog, JSON.stringify(kept));
        }
      }
    }
  } catch {
    // Ignore pruning failures
  }
}

function writeJSON<T>(key: string, value: T): void {
  const serialized = JSON.stringify(value);
  try {
    localStorage.setItem(key, serialized);
  } catch {
    try {
      pruneOldSyncedEntries();
      localStorage.setItem(key, serialized);
    } catch {
      // Ignore quota / private mode errors
    }
  }
}

export function loadSettings(): AppSettings {
  const saved = readJSON<Partial<AppSettings>>(STORAGE_KEYS.settings, {});
  return {
    apiUrl: typeof saved.apiUrl === 'string' ? saved.apiUrl : DEFAULT_SETTINGS.apiUrl,
    apiSecret:
      typeof saved.apiSecret === 'string' ? saved.apiSecret : DEFAULT_SETTINGS.apiSecret,
    geminiApiKey:
      typeof saved.geminiApiKey === 'string'
        ? saved.geminiApiKey
        : DEFAULT_SETTINGS.geminiApiKey,
    usdaApiKey:
      typeof saved.usdaApiKey === 'string'
        ? saved.usdaApiKey
        : DEFAULT_SETTINGS.usdaApiKey,
    calorieTarget:
      typeof saved.calorieTarget === 'number' && saved.calorieTarget >= 500
        ? Math.round(saved.calorieTarget)
        : DEFAULT_SETTINGS.calorieTarget,
    proteinTarget:
      typeof saved.proteinTarget === 'number' && saved.proteinTarget >= 20
        ? Math.round(saved.proteinTarget)
        : DEFAULT_SETTINGS.proteinTarget,
    defaultBodyWeightLb:
      typeof saved.defaultBodyWeightLb === 'number' &&
      saved.defaultBodyWeightLb > 60 &&
      saved.defaultBodyWeightLb < 500
        ? Math.round(saved.defaultBodyWeightLb * 10) / 10
        : DEFAULT_SETTINGS.defaultBodyWeightLb,
    defaultRestSeconds:
      typeof saved.defaultRestSeconds === 'number' && saved.defaultRestSeconds >= 15
        ? saved.defaultRestSeconds
        : DEFAULT_SETTINGS.defaultRestSeconds,
    soundEnabled:
      typeof saved.soundEnabled === 'boolean'
        ? saved.soundEnabled
        : DEFAULT_SETTINGS.soundEnabled,
    hapticsEnabled:
      typeof saved.hapticsEnabled === 'boolean'
        ? saved.hapticsEnabled
        : DEFAULT_SETTINGS.hapticsEnabled,
    showMedicationTracking:
      typeof saved.showMedicationTracking === 'boolean'
        ? saved.showMedicationTracking
        : DEFAULT_SETTINGS.showMedicationTracking,
    waterTargetOz:
      typeof saved.waterTargetOz === 'number' &&
      saved.waterTargetOz >= 16 &&
      saved.waterTargetOz <= 400
        ? Math.round(saved.waterTargetOz)
        : DEFAULT_WATER_TARGET_OZ,
    fiberTargetG:
      typeof saved.fiberTargetG === 'number' &&
      saved.fiberTargetG >= 5 &&
      saved.fiberTargetG <= 120
        ? Math.round(saved.fiberTargetG)
        : DEFAULT_FIBER_TARGET_G,
    sodiumLimitMg:
      typeof saved.sodiumLimitMg === 'number' &&
      saved.sodiumLimitMg >= 500 &&
      saved.sodiumLimitMg <= 8000
        ? Math.round(saved.sodiumLimitMg)
        : DEFAULT_SODIUM_LIMIT_MG,
    medicationName:
      typeof saved.medicationName === 'string' && saved.medicationName.trim()
        ? saved.medicationName.trim()
        : DEFAULT_MEDICATION_NAME,
    medicationCadenceDays:
      typeof saved.medicationCadenceDays === 'number' &&
      saved.medicationCadenceDays >= 1 &&
      saved.medicationCadenceDays <= 30
        ? Math.round(saved.medicationCadenceDays)
        : DEFAULT_MEDICATION_CADENCE_DAYS,
    fitnessGoal:
      saved.fitnessGoal === 'cut' ||
      saved.fitnessGoal === 'maintain' ||
      saved.fitnessGoal === 'bulk'
        ? saved.fitnessGoal
        : DEFAULT_SETTINGS.fitnessGoal,
    onboardingCompleted:
      typeof saved.onboardingCompleted === 'boolean'
        ? saved.onboardingCompleted
        : Boolean(
            (typeof saved.apiUrl === 'string' && saved.apiUrl.trim().length > 0) ||
              (typeof saved.geminiApiKey === 'string' && saved.geminiApiKey.trim().length > 0) ||
              (typeof saved.calorieTarget === 'number' &&
                saved.calorieTarget !== DEFAULT_SETTINGS.calorieTarget)
          ),
    streakCarryoverDays:
      typeof saved.streakCarryoverDays === 'number' &&
      Number.isFinite(saved.streakCarryoverDays) &&
      saved.streakCarryoverDays >= 0 &&
      saved.streakCarryoverDays <= 10000
        ? Math.round(saved.streakCarryoverDays)
        : 0,
    streakCarryoverEndDate:
      typeof saved.streakCarryoverEndDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(saved.streakCarryoverEndDate)
        ? saved.streakCarryoverEndDate
        : undefined,
  };
}

export function saveSettings(settings: AppSettings): void {
  writeJSON(STORAGE_KEYS.settings, settings);
}

export function loadCachedQueue(): QueueItem[] | null {
  return readJSON<QueueItem[] | null>(STORAGE_KEYS.queueCache, null);
}

export function saveCachedQueue(queue: QueueItem[]): void {
  writeJSON(STORAGE_KEYS.queueCache, queue);
}

export function loadQueueDrafts(): Record<string, QueueCardDraft> {
  return readJSON<Record<string, QueueCardDraft>>(STORAGE_KEYS.queueDrafts, {});
}

export function saveQueueDrafts(drafts: Record<string, QueueCardDraft>): void {
  writeJSON(STORAGE_KEYS.queueDrafts, drafts);
}

export function loadExercisePrefs(): Record<string, ExercisePreference> {
  return readJSON<Record<string, ExercisePreference>>(STORAGE_KEYS.exercisePrefs, {});
}

export function saveExercisePrefs(prefs: Record<string, ExercisePreference>): void {
  writeJSON(STORAGE_KEYS.exercisePrefs, prefs);
}

export function loadWorkoutTemplates(): WorkoutTemplate[] {
  return readJSON<WorkoutTemplate[]>(STORAGE_KEYS.workoutTemplates, []);
}

export function saveWorkoutTemplates(templates: WorkoutTemplate[]): void {
  writeJSON(STORAGE_KEYS.workoutTemplates, templates);
}

export function loadCachedExercises(): string[] {
  const cached = readJSON<string[]>(STORAGE_KEYS.exercisesCache, []);
  return cached.length > 0 ? cached : MOCK_EXERCISES;
}

export function saveCachedExercises(exercises: string[]): void {
  writeJSON(STORAGE_KEYS.exercisesCache, exercises);
}

export function loadSessionLog(): SessionLogEntry[] {
  return readJSON<SessionLogEntry[]>(STORAGE_KEYS.sessionLog, []);
}

export function saveSessionLog(entries: SessionLogEntry[]): void {
  writeJSON(STORAGE_KEYS.sessionLog, entries);
}

export function loadOfflineQueue(): OfflineQueueEntry[] {
  return readJSON<OfflineQueueEntry[]>(STORAGE_KEYS.offlineQueue, []);
}

export function saveOfflineQueue(entries: OfflineQueueEntry[]): void {
  writeJSON(STORAGE_KEYS.offlineQueue, entries);
}

export function loadNutritionLog(): NutritionLogEntry[] {
  return readJSON<NutritionLogEntry[]>(STORAGE_KEYS.nutritionLog, []);
}

export function saveNutritionLog(entries: NutritionLogEntry[]): void {
  writeJSON(STORAGE_KEYS.nutritionLog, entries);
}

export function loadOfflineNutrition(): OfflineNutritionEntry[] {
  return readJSON<OfflineNutritionEntry[]>(STORAGE_KEYS.offlineNutrition, []);
}

export function saveOfflineNutrition(entries: OfflineNutritionEntry[]): void {
  writeJSON(STORAGE_KEYS.offlineNutrition, entries);
}

export function loadSavedMeals(): SavedMeal[] {
  return readJSON<SavedMeal[]>(STORAGE_KEYS.savedMeals, []);
}

export function saveSavedMeals(meals: SavedMeal[]): void {
  writeJSON(STORAGE_KEYS.savedMeals, meals);
}

export function loadCustomBarcodes(): Record<string, BarcodeProduct> {
  return readJSON<Record<string, BarcodeProduct>>(STORAGE_KEYS.customBarcodes, {});
}

export function saveCustomBarcodeProduct(product: BarcodeProduct): void {
  const existing = loadCustomBarcodes();
  existing[product.barcode] = product;
  writeJSON(STORAGE_KEYS.customBarcodes, existing);
}

export function saveAllCustomBarcodes(map: Record<string, BarcodeProduct>): void {
  writeJSON(STORAGE_KEYS.customBarcodes, map);
}

export function loadBarcodeApiCache(): Record<string, BarcodeProduct> {
  return readJSON<Record<string, BarcodeProduct>>(STORAGE_KEYS.barcodeApiCache, {});
}

export function saveBarcodeApiCacheEntry(product: BarcodeProduct): void {
  const existing = loadBarcodeApiCache();
  const next: Record<string, BarcodeProduct> = { ...existing, [product.barcode]: product };
  const keys = Object.keys(next);
  if (keys.length > 150) {
    for (const k of keys.slice(0, keys.length - 150)) {
      delete next[k];
    }
  }
  writeJSON(STORAGE_KEYS.barcodeApiCache, next);
}

export function loadOfflineMisc(): OfflineMiscEntry[] {
  return readJSON<OfflineMiscEntry[]>(STORAGE_KEYS.offlineMisc, []);
}

export function saveOfflineMisc(entries: OfflineMiscEntry[]): void {
  writeJSON(STORAGE_KEYS.offlineMisc, entries);
}

export function loadDeletedActivityKeys(): string[] {
  return readJSON<string[]>(STORAGE_KEYS.deletedActivities, []);
}

export function saveDeletedActivityKeys(keys: string[]): void {
  writeJSON(STORAGE_KEYS.deletedActivities, keys.slice(-200));
}

export function loadDeletedLiftKeys(): string[] {
  return readJSON<string[]>(STORAGE_KEYS.deletedLifts, []);
}

export function saveDeletedLiftKeys(keys: string[]): void {
  writeJSON(STORAGE_KEYS.deletedLifts, keys.slice(-200));
}

export function loadCachedStats(): WeeklyStatsData | null {
  return readJSON<WeeklyStatsData | null>(STORAGE_KEYS.statsCache, null);
}

export function saveCachedStats(stats: WeeklyStatsData): void {
  writeJSON(STORAGE_KEYS.statsCache, stats);
}

export function clearCachedStats(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.statsCache);
  } catch {
    // Ignore storage errors
  }
}

export function loadWeightLog(): WeightLogEntry[] {
  return readJSON<WeightLogEntry[]>(STORAGE_KEYS.weightLog, []);
}

export function saveWeightLog(entries: WeightLogEntry[]): void {
  writeJSON(STORAGE_KEYS.weightLog, entries);
}

export function loadStepsLog(): Record<string, StepsLogEntry> {
  return readJSON<Record<string, StepsLogEntry>>(STORAGE_KEYS.stepsLog, {});
}

export function saveStepsLog(entries: Record<string, StepsLogEntry>): void {
  writeJSON(STORAGE_KEYS.stepsLog, entries);
}

export function loadActivityBurnLog(): ActivityBurnEntry[] {
  return readJSON<ActivityBurnEntry[]>(STORAGE_KEYS.activityBurnLog, []);
}

export function saveActivityBurnLog(entries: ActivityBurnEntry[]): void {
  writeJSON(STORAGE_KEYS.activityBurnLog, entries);
}

export function loadMedicationLog(): MedicationLogEntry[] {
  return readJSON<MedicationLogEntry[]>(STORAGE_KEYS.medicationLog, []);
}

export function saveMedicationLog(entries: MedicationLogEntry[]): void {
  writeJSON(STORAGE_KEYS.medicationLog, entries);
}

/** Entry IDs of sheet-imported legacy doses the user deleted, so they are not re-imported. */
export function loadDeletedMedicationImports(): string[] {
  return readJSON<string[]>(STORAGE_KEYS.deletedMedicationImports, []);
}

export function saveDeletedMedicationImports(ids: string[]): void {
  writeJSON(STORAGE_KEYS.deletedMedicationImports, Array.from(new Set(ids)).slice(-300));
}

export function loadWaterByDate(): Record<string, number> {
  return readJSON<Record<string, number>>(STORAGE_KEYS.waterByDate, {});
}

export function saveWaterByDate(entries: Record<string, number>): void {
  const sorted = Object.entries(entries)
    .filter(([, oz]) => Number.isFinite(oz) && oz > 0)
    .sort((a, b) => b[0].localeCompare(a[0]));
  const pruned = Object.fromEntries(sorted.slice(0, 180));
  writeJSON(STORAGE_KEYS.waterByDate, pruned);
}

export function loadLastSyncAt(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.lastSyncAt);
  } catch {
    return null;
  }
}

export function saveLastSyncAt(iso: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.lastSyncAt, iso);
  } catch {
    // Ignore storage errors
  }
}

export function loadLibrarySynced(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.librarySynced) === '1';
  } catch {
    return false;
  }
}

export function saveLibrarySynced(synced: boolean): void {
  try {
    if (synced) {
      localStorage.setItem(STORAGE_KEYS.librarySynced, '1');
    } else {
      localStorage.removeItem(STORAGE_KEYS.librarySynced);
    }
  } catch {
    // Ignore storage errors
  }
}
