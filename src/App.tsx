import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CloudUpload, Layers, ListPlus, Plus, RefreshCw, Zap } from 'lucide-react';
import type { AddExerciseMode } from './components/AddExerciseSheet';
import type { AddMealInitialMode } from './components/AddMealSheet';
import { BottomNav } from './components/BottomNav';
import { HeaderBar } from './components/HeaderBar';
import { MovementSheet } from './components/MovementSheet';
import { NutritionView } from './components/NutritionView';
import { OnboardingModal } from './components/OnboardingModal';
import { PlateCalculatorModal } from './components/PlateCalculatorModal';
import { QueueCard } from './components/QueueCard';
import { RestTimerBanner } from './components/RestTimerBanner';
import { SettingsModal } from './components/SettingsModal';
import { SortableGroup, SortableItem } from './components/Sortable';
import { SundayRecapBanner } from './components/SundayRecapBanner';
import { Toast } from './components/Toast';
import {
  WorkoutCompleteModal,
  type WorkoutSummaryData,
} from './components/WorkoutCompleteModal';
import { WorkoutTemplatesSheet } from './components/WorkoutTemplatesSheet';
import {
  DEFAULT_BODY_WEIGHT_LB,
  DEFAULT_CALORIE_TARGET,
  DEFAULT_FIBER_TARGET_G,
  DEFAULT_PROTEIN_TARGET,
  DEFAULT_SODIUM_LIMIT_MG,
  DEFAULT_WATER_TARGET_OZ,
  calculateStepCalories,
  getTodayISO,
} from './config';

// Heavy, non-initial views and sheets are code-split so the Nutrition tab paints fast.
const StatsView = lazy(() =>
  import('./components/StatsView').then((m) => ({ default: m.StatsView }))
);
const SessionLogView = lazy(() =>
  import('./components/SessionLogView').then((m) => ({ default: m.SessionLogView }))
);
const AddMealSheet = lazy(() =>
  import('./components/AddMealSheet').then((m) => ({ default: m.AddMealSheet }))
);
const AddExerciseSheet = lazy(() =>
  import('./components/AddExerciseSheet').then((m) => ({ default: m.AddExerciseSheet }))
);
import { useBackup } from './hooks/useBackup';
import { useNativeIntegration } from './hooks/useNativeIntegration';
import { useRestTimer } from './hooks/useRestTimer';
import {
  fetchQueueAndExercises,
  postActivityBurn,
  postActivityDelete,
  postLoggedSet,
  postMiscSyncPayload,
  postNutritionDelete,
  postNutritionLog,
  postNutritionUpdate,
  postSetDelete,
  postSetUpdate,
  postStepsLog,
  postSyncActiveQueue,
  postSyncLibrary,
  postWeightLog,
} from './services/api';
import type {
  ActiveTab,
  ActivityBurnEntry,
  ActivityBurnPayload,
  ActivityDeletePayload,
  AppSettings,
  BarcodeProduct,
  ExercisePreference,
  LogSetPayload,
  MealCategory,
  MedicationLogEntry,
  MedicationLogPayload,
  MiscSyncPayload,
  NutritionDeletePayload,
  NutritionLogEntry,
  NutritionLogPayload,
  NutritionSource,
  NutritionUpdatePayload,
  OfflineMiscEntry,
  OfflineNutritionEntry,
  OfflineQueueEntry,
  QueueCardDraft,
  QueueItem,
  SavedMeal,
  SessionLogEntry,
  SetDeletePayload,
  SetUpdatePayload,
  StepsLogEntry,
  ToastMessage,
  WeeklyStatsData,
  WeightLogEntry,
  WeightUnit,
  WorkoutTemplate,
  WorkoutTemplateItem,
} from './types';
import { round1, shiftIsoDate, toLocalISO } from './utils/date';
import { playLogConfirmCue, triggerHaptic, unlockAudio } from './utils/feedback';
import {
  isNativeAndroidApp,
  openNativeHealthConnectSettings,
  openNativeSamsungHealth,
} from './utils/nativeBridge';
import {
  buildExercisePrRecords,
  evaluateExercisePr,
  formatWeightDelta,
  getExerciseHistorySessions,
  normalizeExerciseKey,
} from './utils/pr';
import {
  clearCachedStats,
  loadActivityBurnLog,
  loadCachedExercises,
  loadCachedQueue,
  loadCachedStats,
  loadCustomBarcodes,
  loadDeletedActivityKeys,
  loadDeletedLiftKeys,
  loadDeletedMedicationImports,
  loadExercisePrefs,
  loadLastSyncAt,
  loadLibrarySynced,
  loadMedicationLog,
  loadNutritionLog,
  loadOfflineMisc,
  loadOfflineNutrition,
  loadOfflineQueue,
  loadQueueDrafts,
  loadSavedMeals,
  loadSessionLog,
  loadSettings,
  loadStepsLog,
  loadWeightLog,
  loadWorkoutTemplates,
  saveActivityBurnLog,
  saveAllCustomBarcodes,
  saveCachedExercises,
  saveCachedQueue,
  saveCachedStats,
  saveCustomBarcodeProduct,
  saveDeletedActivityKeys,
  saveDeletedLiftKeys,
  saveDeletedMedicationImports,
  saveExercisePrefs,
  saveLastSyncAt,
  saveLibrarySynced,
  saveMedicationLog,
  saveNutritionLog,
  saveOfflineMisc,
  saveOfflineNutrition,
  saveOfflineQueue,
  saveQueueDrafts,
  saveSavedMeals,
  saveSessionLog,
  saveSettings,
  saveStepsLog,
  saveWaterByDate,
  saveWeightLog,
  saveWorkoutTemplates,
  loadWaterByDate,
} from './utils/storage';
import {
  parseWeeklyRetaDoseImports,
  purgeCorruptedLegacyMedicationEntries,
  sanitizeRemoteMedicationRows,
} from './utils/medicationImport';
import { computeStreak } from './utils/streak';

function makeLocalId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeActivitySignature(
  date: string,
  activity: string,
  durationMinutes: number,
  caloriesBurned: number,
  entryId?: string
): string {
  if (entryId) return `id:${entryId}`;
  return `sig:${date}:${activity}:${durationMinutes}:${caloriesBurned}`;
}

function makeLiftIdentityKey(params: {
  entryId?: string;
  tab?: string;
  row?: number;
  date: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
}): string {
  if (params.tab && params.row !== undefined) {
    return `row:${params.tab}|${params.row}`;
  }
  if (params.entryId) {
    return `id:${params.entryId}`;
  }
  return `lift:${params.date}:${params.exercise.trim().toLowerCase()}:${params.sets}:${params.reps}:${params.weight}`;
}

function isLegacyUnsupportedEndpointError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Missing required field: exercise/i.test(msg);
}

interface InFlightSetTracker {
  deleted?: boolean;
  updatedPayload?: LogSetPayload;
  previousSnapshot: LogSetPayload;
}

interface InFlightMealTracker {
  deleted?: boolean;
  updatedPayload?: NutritionLogPayload;
  previousSnapshot: NutritionLogPayload;
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [queue, setQueue] = useState<QueueItem[]>(() => loadCachedQueue() ?? []);
  const [queueDrafts, setQueueDrafts] = useState<Record<string, QueueCardDraft>>(() =>
    loadQueueDrafts()
  );
  const [exercisePrefs, setExercisePrefs] = useState<Record<string, ExercisePreference>>(() =>
    loadExercisePrefs()
  );
  const [workoutTemplates, setWorkoutTemplates] = useState<WorkoutTemplate[]>(() =>
    loadWorkoutTemplates()
  );
  const [exercises, setExercises] = useState<string[]>(() => loadCachedExercises());
  const [sessionLog, setSessionLog] = useState<SessionLogEntry[]>(() => loadSessionLog());
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueEntry[]>(() =>
    loadOfflineQueue()
  );
  const [nutritionLog, setNutritionLog] = useState<NutritionLogEntry[]>(() =>
    loadNutritionLog()
  );
  const [offlineNutrition, setOfflineNutrition] = useState<OfflineNutritionEntry[]>(() =>
    loadOfflineNutrition()
  );
  const [offlineMisc, setOfflineMisc] = useState<OfflineMiscEntry[]>(() => loadOfflineMisc());
  const [savedMeals, setSavedMeals] = useState<SavedMeal[]>(() => loadSavedMeals());
  const [customBarcodes, setCustomBarcodes] = useState<Record<string, BarcodeProduct>>(() =>
    loadCustomBarcodes()
  );
  const [deletedActivityKeys, setDeletedActivityKeys] = useState<string[]>(() =>
    loadDeletedActivityKeys()
  );
  const [deletedLiftKeys, setDeletedLiftKeys] = useState<string[]>(() => loadDeletedLiftKeys());
  const [locallyAuthoritativeDates, setLocallyAuthoritativeDates] = useState<string[]>([]);
  const [todayIso, setTodayIso] = useState<string>(() => getTodayISO());
  const [selectedNutritionDate, setSelectedNutritionDate] = useState<string>(() =>
    getTodayISO()
  );
  const [editingMealEntry, setEditingMealEntry] = useState<NutritionLogEntry | null>(null);
  const [editingLiftEntry, setEditingLiftEntry] = useState<SessionLogEntry | null>(null);
  const [sheetSchemaVersion, setSheetSchemaVersion] = useState<number | null>(null);
  const [weeklyStats, setWeeklyStats] = useState<WeeklyStatsData | null>(() =>
    loadSettings().apiUrl.trim() ? loadCachedStats() : null
  );
  const [weightLog, setWeightLog] = useState<WeightLogEntry[]>(() => loadWeightLog());
  const [stepsByDate, setStepsByDate] = useState<Record<string, StepsLogEntry>>(() =>
    loadStepsLog()
  );
  const [activityBurnLog, setActivityBurnLog] = useState<ActivityBurnEntry[]>(() =>
    loadActivityBurnLog()
  );
  const [medicationLog, setMedicationLog] = useState<MedicationLogEntry[]>(() =>
    purgeCorruptedLegacyMedicationEntries(loadMedicationLog(), getTodayISO())
  );
  const [waterByDate, setWaterByDate] = useState<Record<string, number>>(() => loadWaterByDate());
  const [sharedMealText, setSharedMealText] = useState<string>('');
  const [dismissedSundayBanner, setDismissedSundayBanner] = useState<boolean>(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(() => loadLastSyncAt());

  // Main screen defaults to Nutrition (Home)
  const [activeTab, setActiveTab] = useState<ActiveTab>('nutrition');
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isRetryingOffline, setIsRetryingOffline] = useState<boolean>(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState<boolean>(() => loadCachedQueue() !== null);

  const [showAddSheet, setShowAddSheet] = useState<boolean>(false);
  const [addExerciseMode, setAddExerciseMode] = useState<AddExerciseMode>('queue');
  const [showTemplatesSheet, setShowTemplatesSheet] = useState<boolean>(false);
  const [showAddMeal, setShowAddMeal] = useState<boolean>(false);
  const [addMealMode, setAddMealMode] = useState<AddMealInitialMode>('photo');
  const [showMovementSheet, setShowMovementSheet] = useState<boolean>(false);
  const [movementSection, setMovementSection] = useState<'steps' | 'workout'>('steps');
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(
    () => !loadSettings().onboardingCompleted
  );
  const [workoutCompleteSummary, setWorkoutCompleteSummary] =
    useState<WorkoutSummaryData | null>(null);
  const [plateCalcState, setPlateCalcState] = useState<{
    open: boolean;
    weight: number;
    unit: WeightUnit;
    onApply?: (wt: number, u: WeightUnit) => void;
  }>({ open: false, weight: 135, unit: 'lb' });
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const retryingRef = useRef<boolean>(false);
  const queueMutationEpochRef = useRef<number>(0);
  const inFlightQueueSyncCountRef = useRef<number>(0);
  const workoutSessionTrackerRef = useRef<{
    startedAtMs: number;
    exercisesCount: number;
    totalSets: number;
    totalVolumeLb: number;
    prsHit: string[];
  } | null>(null);
  const inFlightSetsRef = useRef<Map<string, InFlightSetTracker>>(new Map());
  const inFlightMealsRef = useRef<Map<string, InFlightMealTracker>>(new Map());

  const isMockMode = settings.apiUrl.trim() === '';

  const showToast = useCallback(
    (message: string, variant: ToastMessage['variant'] = 'success') => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: makeLocalId(), message, variant });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, 3000);
    },
    []
  );

  // Persist local caches whenever state updates
  useEffect(() => saveCachedQueue(queue), [queue]);
  useEffect(() => saveQueueDrafts(queueDrafts), [queueDrafts]);
  useEffect(() => saveExercisePrefs(exercisePrefs), [exercisePrefs]);
  useEffect(() => saveWorkoutTemplates(workoutTemplates), [workoutTemplates]);
  useEffect(() => saveCachedExercises(exercises), [exercises]);
  useEffect(() => saveSessionLog(sessionLog), [sessionLog]);
  useEffect(() => saveOfflineQueue(offlineQueue), [offlineQueue]);
  useEffect(() => saveNutritionLog(nutritionLog), [nutritionLog]);
  useEffect(() => saveOfflineNutrition(offlineNutrition), [offlineNutrition]);
  useEffect(() => saveSavedMeals(savedMeals), [savedMeals]);
  useEffect(() => saveAllCustomBarcodes(customBarcodes), [customBarcodes]);
  useEffect(() => saveOfflineMisc(offlineMisc), [offlineMisc]);
  useEffect(() => saveDeletedActivityKeys(deletedActivityKeys), [deletedActivityKeys]);
  useEffect(() => saveDeletedLiftKeys(deletedLiftKeys), [deletedLiftKeys]);
  useEffect(() => {
    if (weeklyStats) saveCachedStats(weeklyStats);
  }, [weeklyStats]);
  useEffect(() => saveWeightLog(weightLog), [weightLog]);
  useEffect(() => saveStepsLog(stepsByDate), [stepsByDate]);
  useEffect(() => saveActivityBurnLog(activityBurnLog), [activityBurnLog]);
  useEffect(() => saveMedicationLog(medicationLog), [medicationLog]);
  useEffect(() => saveWaterByDate(waterByDate), [waterByDate]);

  // PWA shortcuts (?tab=queue|nutrition|stats|session) and share-target (?share=1&text=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'queue' || tab === 'nutrition' || tab === 'stats' || tab === 'session') {
      setActiveTab(tab);
    }
    const shared = [params.get('text'), params.get('title'), params.get('url')]
      .filter((part) => part && part.trim())
      .join(' ')
      .trim();
    const isShare = params.has('share') || params.has('text') || params.has('shared');
    if (isShare) {
      if (shared) setSharedMealText(shared);
      setActiveTab('nutrition');
      setEditingMealEntry(null);
      setAddMealMode('text');
      setShowAddMeal(true);
    }
    const consumedParams = ['tab', 'share', 'text', 'title', 'url', 'shared'];
    let removedAny = false;
    for (const key of consumedParams) {
      if (params.has(key)) {
        params.delete(key);
        removedAny = true;
      }
    }
    if (removedAny) {
      const remainingSearch = params.toString();
      const nextUrl =
        window.location.pathname +
        (remainingSearch ? `?${remainingSearch}` : '') +
        window.location.hash;
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, []);

  const handleSaveExerciseRestPref = useCallback((exerciseName: string, seconds: number) => {
    const key = normalizeExerciseKey(exerciseName);
    if (!key) return;
    setExercisePrefs((prev) => ({
      ...prev,
      [key]: { ...prev[key], restSeconds: seconds },
    }));
  }, []);

  const handleSaveExerciseUnitPref = useCallback((exerciseName: string, unit: WeightUnit) => {
    const key = normalizeExerciseKey(exerciseName);
    if (!key) return;
    setExercisePrefs((prev) => ({
      ...prev,
      [key]: { ...prev[key], unit },
    }));
  }, []);

  const {
    restTimer,
    startRestTimer,
    handleTogglePauseTimer,
    handleAdjustTimerSeconds,
    handleSkipTimer,
    handleCompleteTimer,
  } = useRestTimer({
    soundEnabled: settings.soundEnabled,
    hapticsEnabled: settings.hapticsEnabled,
    onSaveExerciseRestPref: handleSaveExerciseRestPref,
  });

  const handleQueueDraftChange = useCallback(
    (itemId: string, nextDraft: QueueCardDraft | null) => {
      setQueueDrafts((prev) => {
        if (!nextDraft) {
          if (!prev[itemId]) return prev;
          const copy = { ...prev };
          delete copy[itemId];
          return copy;
        }
        return { ...prev, [itemId]: nextDraft };
      });
    },
    []
  );

  const enqueueMiscSync = useCallback((payload: MiscSyncPayload, localId?: string) => {
    setOfflineMisc((prev) => {
      const next = prev.filter((item) => {
        if (payload.type === 'weight' && item.payload.type === 'weight') {
          return item.payload.date !== payload.date;
        }
        if (payload.type === 'steps' && item.payload.type === 'steps') {
          return item.payload.date !== payload.date;
        }
        if (payload.type === 'sync_library' && item.payload.type === 'sync_library') {
          return false;
        }
        if (payload.type === 'sync_queue' && item.payload.type === 'sync_queue') {
          return false;
        }
        if (payload.type === 'update_nutrition' && item.payload.type === 'update_nutrition') {
          if (item.payload.entryId === payload.entryId) return false;
          if (localId && item.localId === localId) return false;
        }
        if (payload.type === 'delete_nutrition' && item.payload.type === 'update_nutrition') {
          if (item.payload.entryId === payload.entryId) return false;
        }
        if (payload.type === 'delete_nutrition' && item.payload.type === 'delete_nutrition') {
          if (item.payload.entryId === payload.entryId) return false;
        }
        if (payload.type === 'delete_activity' && item.payload.type === 'activity') {
          if (item.payload.entryId === payload.entryId) return false;
          if (item.localId === payload.entryId) return false;
        }
        if (payload.type === 'update_set' && item.payload.type === 'update_set') {
          if (item.payload.entryId === payload.entryId) return false;
          if (localId && item.localId === localId) return false;
        }
        if (payload.type === 'delete_set' && item.payload.type === 'update_set') {
          if (item.payload.entryId === payload.entryId) return false;
        }
        if (payload.type === 'delete_set' && item.payload.type === 'delete_set') {
          if (item.payload.entryId === payload.entryId) return false;
        }
        return true;
      });
      return [
        ...next,
        {
          id: makeLocalId(),
          localId,
          queuedAt: new Date().toISOString(),
          payload,
        },
      ];
    });
  }, []);

  const pushQueueToCloud = useCallback(
    (nextQueue: QueueItem[]) => {
      const trimmed = settings.apiUrl.trim();
      if (!trimmed) return;
      const syncPayload = { type: 'sync_queue' as const, queue: nextQueue };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(syncPayload);
        return;
      }
      inFlightQueueSyncCountRef.current += 1;
      void postSyncActiveQueue(trimmed, syncPayload)
        .catch((err) => {
          if (!isLegacyUnsupportedEndpointError(err)) {
            enqueueMiscSync(syncPayload);
          }
        })
        .finally(() => {
          inFlightQueueSyncCountRef.current = Math.max(
            0,
            inFlightQueueSyncCountRef.current - 1
          );
        });
    },
    [enqueueMiscSync, settings.apiUrl]
  );

  const applyDailyNutritionDelta = useCallback(
    (
      date: string,
      delta: { calories: number; protein: number; carbs: number; fat: number; meals: number }
    ) => {
      setLocallyAuthoritativeDates((prev) => (prev.includes(date) ? prev : [...prev, date]));
      setWeeklyStats((prev) => {
        if (!prev) return prev;
        const list = [...(prev.dailyNutrition ?? [])];
        const idx = list.findIndex((d) => d.date === date);
        if (idx >= 0) {
          const cur = list[idx];
          list[idx] = {
            date,
            calories: Math.max(0, Math.round(cur.calories + delta.calories)),
            protein: Math.max(0, Math.round((cur.protein + delta.protein) * 10) / 10),
            carbs: Math.max(0, Math.round((cur.carbs + delta.carbs) * 10) / 10),
            fat: Math.max(0, Math.round((cur.fat + delta.fat) * 10) / 10),
            meals: Math.max(0, cur.meals + delta.meals),
          };
        } else if (delta.meals > 0) {
          list.push({
            date,
            calories: Math.max(0, Math.round(delta.calories)),
            protein: Math.max(0, Math.round(delta.protein * 10) / 10),
            carbs: Math.max(0, Math.round(delta.carbs * 10) / 10),
            fat: Math.max(0, Math.round(delta.fat * 10) / 10),
            meals: Math.max(0, delta.meals),
          });
        }
        return { ...prev, dailyNutrition: list };
      });
    },
    []
  );

  // Retry pending offline payloads
  const retryOfflineQueue = useCallback(
    async (silent = false, overrideUrl?: string) => {
      if (retryingRef.current) return;
      const currentPending = loadOfflineQueue();
      const currentPendingMeals = loadOfflineNutrition();
      const currentPendingMisc = loadOfflineMisc();
      if (
        currentPending.length === 0 &&
        currentPendingMeals.length === 0 &&
        currentPendingMisc.length === 0
      ) {
        return;
      }

      const trimmedUrl = (overrideUrl !== undefined ? overrideUrl : settings.apiUrl).trim();
      if (!trimmedUrl) {
        setOfflineQueue([]);
        setOfflineNutrition([]);
        setOfflineMisc([]);
        setSessionLog((prev) =>
          prev.map((entry) =>
            entry.status === 'pending'
              ? { ...entry, status: 'mock', tab: 'Mock Mode', lastError: undefined }
              : entry
          )
        );
        setNutritionLog((prev) =>
          prev.map((entry) =>
            entry.status === 'pending'
              ? { ...entry, status: 'mock', tab: 'Mock Mode', lastError: undefined }
              : entry
          )
        );
        setWeightLog((prev) =>
          prev.map((w) => (w.status === 'pending' ? { ...w, status: 'mock' } : w))
        );
        setStepsByDate((prev) => {
          const next = { ...prev };
          for (const k of Object.keys(next)) {
            if (next[k].status === 'pending') {
              next[k] = { ...next[k], status: 'mock' };
            }
          }
          return next;
        });
        setActivityBurnLog((prev) =>
          prev.map((a) => (a.status === 'pending' ? { ...a, status: 'mock' } : a))
        );
        setMedicationLog((prev) =>
          prev.map((m) => (m.status === 'pending' ? { ...m, status: 'mock', lastError: undefined } : m))
        );
        if (!silent) showToast('Resolved pending logs in Local Mode', 'info');
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!silent) showToast('Still offline — will auto-sync when connected', 'warning');
        return;
      }

      retryingRef.current = true;
      setIsRetryingOffline(true);

      const settledSetIds = new Set<string>();
      const settledMealIds = new Set<string>();
      const settledMiscIds = new Set<string>();
      let failedCount = 0;
      let syncedCount = 0;

      for (const item of currentPending) {
        try {
          const res = await postLoggedSet(trimmedUrl, { ...item.payload, isRetry: true });
          settledSetIds.add(item.localId);
          syncedCount += 1;
          setSessionLog((prev) =>
            prev.map((entry) =>
              entry.localId === item.localId
                ? {
                    ...entry,
                    status: 'synced',
                    tab: res.tab,
                    row: res.row,
                    lastError: undefined,
                  }
                : entry
            )
          );
        } catch (err) {
          failedCount += 1;
          const msg = err instanceof Error ? err.message : 'Sync failed';
          setSessionLog((prev) =>
            prev.map((entry) =>
              entry.localId === item.localId ? { ...entry, lastError: msg } : entry
            )
          );
        }
      }

      for (const mealItem of currentPendingMeals) {
        try {
          const res = await postNutritionLog(trimmedUrl, mealItem.payload);
          settledMealIds.add(mealItem.localId);
          syncedCount += 1;
          setNutritionLog((prev) =>
            prev.map((entry) =>
              entry.localId === mealItem.localId
                ? {
                    ...entry,
                    status: 'synced',
                    tab: res.tab,
                    row: res.row,
                    lastError: undefined,
                  }
                : entry
            )
          );
        } catch (err) {
          failedCount += 1;
          const msg = err instanceof Error ? err.message : 'Sync failed';
          setNutritionLog((prev) =>
            prev.map((entry) =>
              entry.localId === mealItem.localId ? { ...entry, lastError: msg } : entry
            )
          );
        }
      }

      for (const miscItem of currentPendingMisc) {
        try {
          const res = await postMiscSyncPayload(trimmedUrl, miscItem.payload);
          settledMiscIds.add(miscItem.id);
          syncedCount += 1;
          const p = miscItem.payload;
          if (p.type === 'weight') {
            setWeightLog((prev) =>
              prev.map((w) =>
                w.date === p.date ? { ...w, status: 'synced', tab: res.tab } : w
              )
            );
          } else if (p.type === 'steps') {
            setStepsByDate((prev) =>
              prev[p.date] ? { ...prev, [p.date]: { ...prev[p.date], status: 'synced' } } : prev
            );
          } else if (p.type === 'activity') {
            setActivityBurnLog((prev) =>
              prev.map((a) =>
                a.localId === miscItem.localId
                  ? { ...a, status: 'synced', row: res.row, lastError: undefined }
                  : a
              )
            );
          } else if (p.type === 'medication') {
            const medId = miscItem.localId ?? p.entryId;
            if (medId) {
              setMedicationLog((prev) =>
                prev.map((m) =>
                  m.localId === medId || m.payload.entryId === medId
                    ? { ...m, status: 'synced', row: res.row ?? m.row, lastError: undefined }
                    : m
                )
              );
            }
          } else if (p.type === 'update_nutrition' && miscItem.localId) {
            setNutritionLog((prev) =>
              prev.map((e) =>
                e.localId === miscItem.localId
                  ? { ...e, status: 'synced', row: res.row ?? e.row, lastError: undefined }
                  : e
              )
            );
          } else if (p.type === 'update_set' && miscItem.localId) {
            setSessionLog((prev) =>
              prev.map((e) =>
                e.localId === miscItem.localId
                  ? {
                      ...e,
                      status: 'synced',
                      tab: res.tab ?? e.tab,
                      row: res.row ?? e.row,
                      lastError: undefined,
                    }
                  : e
              )
            );
          } else if (p.type === 'sync_library') {
            saveLibrarySynced(true);
          }
        } catch (err) {
          if (isLegacyUnsupportedEndpointError(err)) {
            settledMiscIds.add(miscItem.id);
          } else {
            failedCount += 1;
          }
        }
      }

      if (settledSetIds.size > 0) {
        setOfflineQueue((prev) => prev.filter((item) => !settledSetIds.has(item.localId)));
      }
      if (settledMealIds.size > 0) {
        setOfflineNutrition((prev) => prev.filter((item) => !settledMealIds.has(item.localId)));
      }
      if (settledMiscIds.size > 0) {
        setOfflineMisc((prev) => prev.filter((item) => !settledMiscIds.has(item.id)));
      }
      retryingRef.current = false;
      setIsRetryingOffline(false);

      const totalRemaining = failedCount;
      if (syncedCount > 0 && totalRemaining === 0) {
        showToast(
          `Synced ${syncedCount} pending item${syncedCount === 1 ? '' : 's'}!`,
          'success'
        );
      } else if (syncedCount > 0 && totalRemaining > 0) {
        showToast(`Synced ${syncedCount}, ${totalRemaining} still pending`, 'warning');
      } else if (!silent && totalRemaining > 0) {
        showToast('Sync failed — still saved offline', 'warning');
      }
    },
    [settings.apiUrl, showToast]
  );

  const pushLibraryToCloud = useCallback(
    (
      nextMeals: SavedMeal[],
      nextBarcodes: Record<string, BarcodeProduct>,
      targetsOverride?: { calorieTarget: number; proteinTarget: number },
      apiUrlOverride?: string
    ) => {
      const trimmed = (apiUrlOverride ?? settings.apiUrl).trim();
      if (!trimmed) return;
      const syncPayload = {
        type: 'sync_library' as const,
        savedMeals: nextMeals,
        customBarcodes: nextBarcodes,
        targets: targetsOverride ?? {
          calorieTarget: settings.calorieTarget,
          proteinTarget: settings.proteinTarget,
        },
      };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(syncPayload);
        return;
      }
      void postSyncLibrary(trimmed, syncPayload)
        .then(() => {
          saveLibrarySynced(true);
        })
        .catch((err) => {
          if (!isLegacyUnsupportedEndpointError(err)) {
            enqueueMiscSync(syncPayload);
          }
        });
    },
    [enqueueMiscSync, settings.apiUrl, settings.calorieTarget, settings.proteinTarget]
  );

  // Fetch queue + exercise list + history from Apps Script (or Local Mode)
  const syncQueue = useCallback(
    async (
      overrideUrl?: string,
      announce = false,
      options?: {
        mergeLocalLibrary?: boolean;
        skipTargetsRestore?: boolean;
        apiSecretOverride?: string;
      }
    ) => {
      const targetUrl = overrideUrl !== undefined ? overrideUrl : settings.apiUrl;
      const syncStartEpoch = queueMutationEpochRef.current;
      setIsSyncing(true);
      try {
        const data = await fetchQueueAndExercises(targetUrl, {
          apiSecret: options?.apiSecretOverride,
        });
        if (targetUrl.trim()) {
          const hasPendingQueueSync = loadOfflineMisc().some(
            (m) => m.payload.type === 'sync_queue'
          );
          const localQueueChangedDuringFetch =
            queueMutationEpochRef.current !== syncStartEpoch ||
            inFlightQueueSyncCountRef.current > 0;

          if (!hasPendingQueueSync && !localQueueChangedDuringFetch) {
            const completedQueueIds = new Set<string>();
            for (const o of loadOfflineQueue()) {
              if (o.payload.queueId) completedQueueIds.add(o.payload.queueId);
            }
            for (const tracker of inFlightSetsRef.current.values()) {
              if (tracker.previousSnapshot.queueId) {
                completedQueueIds.add(tracker.previousSnapshot.queueId);
              }
            }
            const reconciledQueue =
              completedQueueIds.size > 0
                ? data.queue.filter((q) => !completedQueueIds.has(q.id))
                : data.queue;
            setQueue(reconciledQueue);
          }
        }
        if (data.exercises.length > 0) {
          setExercises(data.exercises);
        }
        if (!targetUrl.trim()) {
          setSheetSchemaVersion(null);
          setWeeklyStats(null);
          clearCachedStats();
          saveLibrarySynced(false);
        } else {
          setSheetSchemaVersion(data.schemaVersion ?? 1);
          if (data.stats) {
            setWeeklyStats(data.stats);
            setLocallyAuthoritativeDates([]);
          }
        }

        // Reconcile multi-day meals, workouts, weights, steps & burns from Google Sheets
        if (targetUrl.trim() && data.history) {
          const hist = data.history;
          const pendingMiscNow = loadOfflineMisc();

          if (hist.meals && hist.meals.length > 0) {
            const pendingDeletedMealIds = new Set<string>();
            const pendingDeletedMealSigs = new Set<string>();
            const pendingUpdatedMealIds = new Set<string>();
            const pendingUpdatedMealRows = new Set<string>();
            for (const item of pendingMiscNow) {
              if (item.payload.type === 'delete_nutrition') {
                if (item.payload.entryId) pendingDeletedMealIds.add(item.payload.entryId);
                pendingDeletedMealSigs.add(
                  `${item.payload.date}|${item.payload.name.trim().toLowerCase()}|${item.payload.calories}|${item.payload.time ?? ''}`
                );
              } else if (item.payload.type === 'update_nutrition') {
                if (item.payload.entryId) pendingUpdatedMealIds.add(item.payload.entryId);
                if (item.payload.row !== undefined && item.payload.previousDate) {
                  pendingUpdatedMealRows.add(`${item.payload.previousDate}|${item.payload.row}`);
                }
              }
            }

            setNutritionLog((prev) => {
              const next = [...prev];
              let changed = false;

              for (const rm of hist.meals!) {
                const delSig = `${rm.date}|${rm.name.trim().toLowerCase()}|${rm.calories}|${rm.time}`;
                if (
                  pendingDeletedMealIds.has(rm.entryId) ||
                  pendingDeletedMealSigs.has(delSig) ||
                  pendingUpdatedMealIds.has(rm.entryId) ||
                  (rm.row !== undefined && pendingUpdatedMealRows.has(`${rm.date}|${rm.row}`)) ||
                  inFlightMealsRef.current.has(rm.entryId)
                ) {
                  continue;
                }

                const validMeal: MealCategory = (
                  ['Breakfast', 'Lunch', 'Dinner', 'Snack'] as const
                ).includes(rm.meal as MealCategory)
                  ? (rm.meal as MealCategory)
                  : 'Snack';
                const validSource: NutritionSource = (
                  ['photo', 'text', 'barcode', 'manual', 'saved'] as const
                ).includes(rm.source as NutritionSource)
                  ? (rm.source as NutritionSource)
                  : 'manual';

                const matchIdx = next.findIndex(
                  (e) =>
                    e.localId === rm.entryId ||
                    e.payload.entryId === rm.entryId ||
                    (rm.row !== undefined && e.row === rm.row && e.payload.date === rm.date) ||
                    (e.payload.date === rm.date &&
                      e.payload.name.trim().toLowerCase() === rm.name.trim().toLowerCase() &&
                      e.payload.calories === rm.calories &&
                      e.payload.time === rm.time)
                );

                if (matchIdx >= 0) {
                  const cur = next[matchIdx];
                  if (
                    cur.status === 'synced' &&
                    (cur.payload.calories !== rm.calories ||
                      cur.payload.protein !== rm.protein ||
                      cur.payload.name !== rm.name ||
                      cur.row !== rm.row)
                  ) {
                    changed = true;
                    next[matchIdx] = {
                      ...cur,
                      row: rm.row,
                      payload: {
                        ...cur.payload,
                        entryId: rm.entryId,
                        date: rm.date,
                        time: rm.time,
                        meal: validMeal,
                        name: rm.name,
                        calories: rm.calories,
                        protein: rm.protein,
                        carbs: rm.carbs,
                        fat: rm.fat,
                        servingLabel: rm.servingLabel,
                        source: validSource,
                        notes: rm.notes,
                        ...(rm.fiber && rm.fiber > 0 ? { fiber: rm.fiber } : {}),
                        ...(rm.sodium && rm.sodium > 0 ? { sodium: rm.sodium } : {}),
                      },
                    };
                  }
                } else {
                  changed = true;
                  next.push({
                    localId: rm.entryId,
                    loggedAt: `${rm.date}T12:00:00.000Z`,
                    status: 'synced',
                    tab: 'Nutrition_Log',
                    row: rm.row,
                    payload: {
                      type: 'nutrition',
                      entryId: rm.entryId,
                      date: rm.date,
                      time: rm.time,
                      meal: validMeal,
                      name: rm.name,
                      calories: rm.calories,
                      protein: rm.protein,
                      carbs: rm.carbs,
                      fat: rm.fat,
                      servingLabel: rm.servingLabel,
                      source: validSource,
                      notes: rm.notes,
                      ...(rm.fiber && rm.fiber > 0 ? { fiber: rm.fiber } : {}),
                      ...(rm.sodium && rm.sodium > 0 ? { sodium: rm.sodium } : {}),
                    },
                  });
                }
              }

              return changed ? next : prev;
            });
          }

          if (hist.lifts && hist.lifts.length > 0) {
            const deletedLiftSet = new Set(loadDeletedLiftKeys());
            const pendingUpdatedLiftRows = new Set<string>();
            const pendingDeletedLiftRows = new Set<string>();
            for (const item of pendingMiscNow) {
              if (item.payload.type === 'delete_set') {
                if (item.payload.tab && item.payload.row !== undefined) {
                  pendingDeletedLiftRows.add(`${item.payload.tab}|${item.payload.row}`);
                }
              } else if (item.payload.type === 'update_set') {
                if (item.payload.tab && item.payload.row !== undefined) {
                  pendingUpdatedLiftRows.add(`${item.payload.tab}|${item.payload.row}`);
                }
              }
            }

            setSessionLog((prev) => {
              const next = [...prev];
              let changed = false;

              for (const rl of hist.lifts!) {
                const tabRowKey = `${rl.tab}|${rl.row}`;
                const rowDeleteKey = `row:${tabRowKey}`;
                if (
                  deletedLiftSet.has(rowDeleteKey) ||
                  pendingDeletedLiftRows.has(tabRowKey) ||
                  pendingUpdatedLiftRows.has(tabRowKey)
                ) {
                  continue;
                }

                const matchIdx = next.findIndex(
                  (e) =>
                    (e.tab === rl.tab && e.row === rl.row) ||
                    (!e.row &&
                      e.payload.date === rl.date &&
                      e.payload.exercise.trim().toLowerCase() ===
                        rl.exercise.trim().toLowerCase() &&
                      e.payload.sets === rl.sets &&
                      e.payload.reps === rl.reps &&
                      e.payload.weight === rl.weight)
                );

                if (matchIdx >= 0) {
                  const cur = next[matchIdx];
                  if (
                    cur.status === 'synced' &&
                    (cur.payload.weight !== rl.weight ||
                      cur.payload.reps !== rl.reps ||
                      cur.payload.sets !== rl.sets ||
                      cur.payload.exercise !== rl.exercise ||
                      cur.row !== rl.row)
                  ) {
                    changed = true;
                    next[matchIdx] = {
                      ...cur,
                      tab: rl.tab,
                      row: rl.row,
                      payload: {
                        ...cur.payload,
                        date: rl.date,
                        muscleGroup: rl.muscleGroup,
                        exercise: rl.exercise,
                        sets: rl.sets,
                        reps: rl.reps,
                        weight: rl.weight,
                        rir: rl.rir,
                        notes: rl.notes,
                      },
                    };
                  }
                } else {
                  changed = true;
                  next.push({
                    localId: `sheet-lift-${rl.tab}-${rl.row}`,
                    loggedAt: `${rl.date}T12:00:00.000Z`,
                    status: 'synced',
                    tab: rl.tab,
                    row: rl.row,
                    payload: {
                      queueId: '',
                      date: rl.date,
                      muscleGroup: rl.muscleGroup,
                      exercise: rl.exercise,
                      sets: rl.sets,
                      reps: rl.reps,
                      weight: rl.weight,
                      rir: rl.rir,
                      notes: rl.notes,
                    },
                  });
                }
              }

              return changed ? next : prev;
            });
          }

          if (hist.weights && hist.weights.length > 0) {
            const pendingWeightDates = new Set<string>();
            for (const item of pendingMiscNow) {
              if (item.payload.type === 'weight') pendingWeightDates.add(item.payload.date);
            }

            setWeightLog((prev) => {
              const byDate = new Map(prev.map((w) => [w.date, w]));
              let changed = false;

              for (const rw of hist.weights!) {
                if (pendingWeightDates.has(rw.date)) continue;
                const existing = byDate.get(rw.date);
                if (!existing) {
                  changed = true;
                  byDate.set(rw.date, {
                    date: rw.date,
                    weight: rw.weight,
                    notes: rw.notes,
                    loggedAt: `${rw.date}T08:00:00.000Z`,
                    status: 'synced',
                    tab: rw.tab,
                  });
                } else if (
                  existing.status === 'synced' &&
                  (existing.weight !== rw.weight || (existing.notes ?? '') !== (rw.notes ?? ''))
                ) {
                  changed = true;
                  byDate.set(rw.date, {
                    ...existing,
                    weight: rw.weight,
                    notes: rw.notes,
                    tab: rw.tab ?? existing.tab,
                  });
                }
              }

              if (!changed) return prev;
              return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
            });
          }

          if (hist.steps && hist.steps.length > 0) {
            setStepsByDate((prev) => {
              let changed = false;
              const next = { ...prev };
              for (const rs of hist.steps!) {
                const cur = next[rs.date];
                if (!cur || rs.steps > cur.steps) {
                  changed = true;
                  next[rs.date] = {
                    date: rs.date,
                    steps: rs.steps,
                    caloriesBurned: rs.caloriesBurned,
                    updatedAt: `${rs.date}T12:00:00.000Z`,
                    status: 'synced',
                  };
                }
              }
              return changed ? next : prev;
            });
          }

          if (hist.activities && hist.activities.length > 0) {
            const deletedSet = new Set(loadDeletedActivityKeys());
            const fallbackWt = settings.defaultBodyWeightLb ?? DEFAULT_BODY_WEIGHT_LB;
            setActivityBurnLog((prev) => {
              const additions: ActivityBurnEntry[] = [];
              for (const ra of hist.activities!) {
                const valSig = makeActivitySignature(
                  ra.date,
                  ra.activity,
                  ra.durationMinutes,
                  ra.caloriesBurned
                );
                if (deletedSet.has(`id:${ra.entryId}`) || deletedSet.has(valSig)) continue;
                const exists = prev.some(
                  (a) =>
                    a.localId === ra.entryId ||
                    a.payload.entryId === ra.entryId ||
                    (a.payload.date === ra.date &&
                      a.payload.activity === ra.activity &&
                      a.payload.durationMinutes === ra.durationMinutes &&
                      a.payload.caloriesBurned === ra.caloriesBurned)
                );
                if (!exists) {
                  additions.push({
                    localId: ra.entryId,
                    loggedAt: `${ra.date}T12:00:00.000Z`,
                    status: 'synced',
                    row: ra.row,
                    payload: {
                      type: 'activity',
                      entryId: ra.entryId,
                      date: ra.date,
                      activity: (ra.activity as ActivityBurnPayload['activity']) || 'Custom',
                      durationMinutes: ra.durationMinutes,
                      intensity: 'Moderate',
                      caloriesBurned: ra.caloriesBurned,
                      weightUsed: fallbackWt,
                      source: ra.source === 'ai' ? 'ai' : 'manual',
                      notes: ra.notes ?? '',
                    },
                  });
                }
              }
              return additions.length > 0 ? [...prev, ...additions] : prev;
            });
          }
        }

        // Reconcile GLP-1 / medication dose history from Google Sheets.
        // Newer Code.gs deployments return `medications` (including legacy sheet doses);
        // older deployments lack it (or may return a misread "Dose #" counter table), so
        // sanitize legacy rows and fall back to Dashboard weekly Reta summaries when needed.
        {
          const syncTodayIso = toLocalISO(new Date());
          const hasRemoteMeds = Array.isArray(data.medications);
          const sanitized = hasRemoteMeds
            ? sanitizeRemoteMedicationRows(data.medications!, syncTodayIso)
            : { rows: [], droppedCorruptedTable: false };
          const legacyFallback =
            !hasRemoteMeds || sanitized.droppedCorruptedTable
              ? parseWeeklyRetaDoseImports(
                  data.stats?.weeks ?? [],
                  syncTodayIso,
                  settings.medicationName || 'Retatrutide'
                )
              : [];
          const remoteMedRows = [...sanitized.rows, ...legacyFallback];
          if (targetUrl.trim() && (remoteMedRows.length > 0 || sanitized.droppedCorruptedTable)) {
            const dismissedImports = new Set(loadDeletedMedicationImports());
            const isoDiffDays = (a: string, b: string) =>
              Math.round(
                (new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime()) /
                  86_400_000
              );
            const toEntry = (rm: (typeof remoteMedRows)[number]): MedicationLogEntry => ({
              localId: rm.entryId,
              loggedAt: `${rm.date}T12:00:00.000Z`,
              status: 'synced',
              row: rm.row,
              payload: {
                type: 'medication',
                entryId: rm.entryId,
                date: rm.date,
                time: rm.time,
                medication: rm.medication,
                doseMg: rm.doseMg,
                site: rm.site,
                sideEffects: Array.isArray(rm.sideEffects)
                  ? rm.sideEffects
                  : typeof rm.sideEffects === 'string' && rm.sideEffects
                    ? rm.sideEffects
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean)
                    : [],
                foodNoise: rm.foodNoise,
                notes: rm.notes,
              },
            });
            setMedicationLog((prev) => {
              let working = purgeCorruptedLegacyMedicationEntries(prev, syncTodayIso);
              let changed = working.length !== prev.length;
              const isSummaryId = (id?: string) => Boolean(id && id.startsWith('sheet-legacy-summary-'));
              for (const rm of remoteMedRows) {
                if (dismissedImports.has(rm.entryId)) continue;
                const rmIsSummary = isSummaryId(rm.entryId);
                const sameDoseNear = (m: MedicationLogEntry) =>
                  Math.abs((m.payload.doseMg || 0) - rm.doseMg) < 0.01 &&
                  Math.abs(isoDiffDays(m.payload.date, rm.date)) <= 6;

                // A precise sheet-table or in-app dose supersedes an approximate weekly summary.
                if (!rmIsSummary) {
                  const before = working.length;
                  working = working.filter(
                    (m) => !(isSummaryId(m.localId) && sameDoseNear(m))
                  );
                  if (working.length !== before) changed = true;
                } else if (working.some((m) => sameDoseNear(m))) {
                  // Weekly summary already represented by a precise or existing dose.
                  continue;
                }

                const exists = working.some(
                  (m) =>
                    m.localId === rm.entryId ||
                    m.payload.entryId === rm.entryId ||
                    (m.payload.date === rm.date &&
                      m.payload.medication === rm.medication &&
                      m.payload.doseMg === rm.doseMg)
                );
                if (exists) continue;
                working = [...working, toEntry(rm)];
                changed = true;
              }
              return changed ? working : prev;
            });
          }
        }

        if (targetUrl.trim() && (data.schemaVersion ?? 1) >= 2) {
          const hasPendingLibrarySync = loadOfflineMisc().some(
            (m) => m.payload.type === 'sync_library'
          );
          const remoteMeals = Array.isArray(data.savedMeals) ? data.savedMeals : [];
          const remoteBarcodes =
            data.customBarcodes && typeof data.customBarcodes === 'object'
              ? data.customBarcodes
              : {};
          const remoteHasData =
            remoteMeals.length > 0 ||
            Object.keys(remoteBarcodes).length > 0 ||
            (data.targets !== undefined &&
              (data.targets.calorieTarget !== DEFAULT_CALORIE_TARGET ||
                data.targets.proteinTarget !== DEFAULT_PROTEIN_TARGET));

          if (remoteHasData) {
            saveLibrarySynced(true);
          }

          if (!hasPendingLibrarySync) {
            if (options?.mergeLocalLibrary) {
              const prevMeals = loadSavedMeals();
              const prevBarcodes = loadCustomBarcodes();
              const seenNames = new Set(remoteMeals.map((m) => m.name.trim().toLowerCase()));
              const localOnlyMeals = prevMeals.filter(
                (m) => m?.name && !seenNames.has(m.name.trim().toLowerCase())
              );
              const mergedMeals = [...remoteMeals, ...localOnlyMeals];
              const mergedBarcodes = { ...remoteBarcodes, ...prevBarcodes };

              setSavedMeals(mergedMeals);
              setCustomBarcodes(mergedBarcodes);

              if (!options.skipTargetsRestore && data.targets) {
                setSettings((prev) => {
                  if (
                    prev.calorieTarget === data.targets!.calorieTarget &&
                    prev.proteinTarget === data.targets!.proteinTarget
                  ) {
                    return prev;
                  }
                  const updated = {
                    ...prev,
                    calorieTarget: data.targets!.calorieTarget,
                    proteinTarget: data.targets!.proteinTarget,
                  };
                  saveSettings(updated);
                  return updated;
                });
              }

              const latestLocalSettings = loadSettings();
              const effectiveTargets = options.skipTargetsRestore
                ? {
                    calorieTarget: latestLocalSettings.calorieTarget,
                    proteinTarget: latestLocalSettings.proteinTarget,
                  }
                : (data.targets ?? {
                    calorieTarget: latestLocalSettings.calorieTarget,
                    proteinTarget: latestLocalSettings.proteinTarget,
                  });

              const localAddedItems =
                localOnlyMeals.length > 0 ||
                Object.keys(mergedBarcodes).length > Object.keys(remoteBarcodes).length;

              if (localAddedItems || options.skipTargetsRestore) {
                pushLibraryToCloud(
                  mergedMeals,
                  mergedBarcodes,
                  effectiveTargets,
                  targetUrl.trim()
                );
              }
            } else {
              const alreadySynced = loadLibrarySynced();
              if (alreadySynced || remoteHasData) {
                setSavedMeals(remoteMeals);
                setCustomBarcodes(remoteBarcodes);
                if (data.targets) {
                  setSettings((prev) => {
                    if (
                      prev.calorieTarget === data.targets!.calorieTarget &&
                      prev.proteinTarget === data.targets!.proteinTarget
                    ) {
                      return prev;
                    }
                    const updated = {
                      ...prev,
                      calorieTarget: data.targets!.calorieTarget,
                      proteinTarget: data.targets!.proteinTarget,
                    };
                    saveSettings(updated);
                    return updated;
                  });
                }
              } else {
                const prevMeals = loadSavedMeals();
                const prevBarcodes = loadCustomBarcodes();
                const curSettings = loadSettings();
                const localHasCustomData =
                  prevMeals.length > 0 ||
                  Object.keys(prevBarcodes).length > 0 ||
                  curSettings.calorieTarget !== DEFAULT_CALORIE_TARGET ||
                  curSettings.proteinTarget !== DEFAULT_PROTEIN_TARGET;
                if (localHasCustomData) {
                  pushLibraryToCloud(
                    prevMeals,
                    prevBarcodes,
                    {
                      calorieTarget: curSettings.calorieTarget,
                      proteinTarget: curSettings.proteinTarget,
                    },
                    targetUrl.trim()
                  );
                }
              }
            }
          }
        }

        const nowIso = new Date().toISOString();
        setLastSyncAt(nowIso);
        saveLastSyncAt(nowIso);
        setHasLoadedOnce(true);

        if (announce) {
          if (targetUrl.trim() === '') {
            showToast('Local Mode active', 'info');
          } else if ((data.schemaVersion ?? 1) < 2) {
            showToast(
              'Connected to Sheet — redeploy Code.gs (New version) to create Nutrition_Log',
              'warning'
            );
          } else {
            showToast(
              `Synced Sheet ✓ (Nutrition_Log ready · ${data.queue.length} queued)`,
              'success'
            );
          }
        }
      } catch (err) {
        setHasLoadedOnce(true);
        const msg =
          err instanceof Error && /Unauthorized/i.test(err.message)
            ? 'Sheet API Secret mismatch — check Settings'
            : err instanceof Error && err.name === 'AbortError'
              ? 'Sync timed out — showing cached queue'
              : 'Could not reach Sheets — showing cached queue';
        showToast(msg, 'warning');
      } finally {
        setIsSyncing(false);
      }
    },
    [
      pushLibraryToCloud,
      settings.apiUrl,
      settings.defaultBodyWeightLb,
      settings.medicationName,
      showToast,
    ]
  );

  // Initial load: flush pending offline writes first (if online), then fetch queue & Sheet state
  useEffect(() => {
    const runInitSync = async () => {
      const hasPending =
        loadOfflineQueue().length > 0 ||
        loadOfflineNutrition().length > 0 ||
        loadOfflineMisc().length > 0;
      if (
        settings.apiUrl.trim() !== '' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        hasPending
      ) {
        await retryOfflineQueue(false);
      }
      await syncQueue(settings.apiUrl, false);
    };
    void runInitSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Online/offline listeners + auto-retry when coming back online
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void retryOfflineQueue(false);
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [retryOfflineQueue]);

  const prRecordsByExercise = useMemo(
    () => buildExercisePrRecords(sessionLog, weeklyStats?.prs),
    [sessionLog, weeklyStats?.prs]
  );

  // Core Log Set(s) handler (supports both single ad-hoc sets and multi-weight drop/pyramid sets)
  const handleLogSets = useCallback(
    (rawPayloads: LogSetPayload[], removeQueueId?: string) => {
      if (rawPayloads.length === 0) return;
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);

      const firstEx = rawPayloads[0].exercise;
      const exKey = normalizeExerciseKey(firstEx);
      const prRec = prRecordsByExercise.get(exKey);

      let prBanner: string | null = null;
      for (const p of rawPayloads) {
        const ev = evaluateExercisePr(prRec, p.weight, p.reps);
        if (ev.isWeightPr) {
          prBanner = `🏆 Weight PR! ${p.exercise} ${p.weight} lb (${formatWeightDelta(ev.weightDelta)})`;
          break;
        }
        if (ev.isRepPr && !prBanner) {
          prBanner = `🏆 Rep PR! ${p.exercise} ${p.weight} lb × ${p.reps} (+${ev.repDelta} reps)`;
        } else if (ev.is1RmPr && !prBanner) {
          prBanner = `🏆 Est 1RM PR! ${p.exercise} (${ev.est1Rm} lb)`;
        }
      }

      if (prBanner) {
        triggerHaptic([40, 60, 90], settings.hapticsEnabled);
      }

      if (removeQueueId) {
        const remainingCount = queue.filter((item) => item.id !== removeQueueId).length;
        const addedSets = rawPayloads.reduce((s, p) => s + Math.max(1, p.sets), 0);
        const addedVol = Math.round(
          rawPayloads.reduce((s, p) => s + p.sets * p.reps * p.weight, 0)
        );
        const curTracker = workoutSessionTrackerRef.current ?? {
          startedAtMs: Date.now() - 15 * 60_000,
          exercisesCount: 0,
          totalSets: 0,
          totalVolumeLb: 0,
          prsHit: [],
        };
        curTracker.exercisesCount += 1;
        curTracker.totalSets += addedSets;
        curTracker.totalVolumeLb += addedVol;
        if (prBanner) curTracker.prsHit.push(prBanner.replace(/^🏆\s*/, ''));
        workoutSessionTrackerRef.current = curTracker;

        if (remainingCount === 0 && curTracker.exercisesCount >= 1) {
          const elapsedMins = Math.max(
            10,
            Math.round((Date.now() - curTracker.startedAtMs) / 60_000)
          );
          setWorkoutCompleteSummary({
            durationMinutes: elapsedMins,
            exercisesCount: curTracker.exercisesCount,
            totalSets: curTracker.totalSets,
            totalVolumeLb: curTracker.totalVolumeLb,
            prsHit: [...curTracker.prsHit],
          });
          workoutSessionTrackerRef.current = null;
        }

        queueMutationEpochRef.current += 1;
        setQueue((prev) => prev.filter((item) => item.id !== removeQueueId));
        handleQueueDraftChange(removeQueueId, null);
        setOfflineMisc((prev) =>
          prev.map((m) =>
            m.payload.type === 'sync_queue'
              ? {
                  ...m,
                  payload: {
                    ...m.payload,
                    queue: m.payload.queue.filter((q) => q.id !== removeQueueId),
                  },
                }
              : m
          )
        );
      }

      if (rawPayloads[0].date === getTodayISO()) {
        const prefRest = exercisePrefs[exKey]?.restSeconds ?? settings.defaultRestSeconds;
        startRestTimer(prefRest, firstEx, false);
      }

      const mock = settings.apiUrl.trim() === '';
      const prepared = rawPayloads.map((raw) => {
        const localId = makeLocalId();
        const payload: LogSetPayload = { ...raw, entryId: localId };
        const entry: SessionLogEntry = {
          localId,
          loggedAt: new Date().toISOString(),
          payload,
          status: mock ? 'mock' : 'pending',
          tab: mock ? 'Mock Mode' : undefined,
        };
        return { localId, payload, entry };
      });

      setSessionLog((prev) => [...prepared.map((x) => x.entry).reverse(), ...prev]);

      if (mock) {
        showToast(prBanner ?? 'Logged locally', 'success');
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setOfflineQueue((prev) => [
          ...prev,
          ...prepared.map((x) => ({
            localId: x.localId,
            queuedAt: new Date().toISOString(),
            payload: x.payload,
          })),
        ]);
        showToast(
          prBanner ? `${prBanner} · saved offline` : 'Offline — saved locally to retry',
          'warning'
        );
        return;
      }

      showToast(prBanner ?? `Logging ${firstEx}...`, prBanner ? 'success' : 'info');

      for (const item of prepared) {
        const { localId, payload } = item;
        inFlightSetsRef.current.set(localId, { previousSnapshot: payload });

        void postLoggedSet(settings.apiUrl, payload)
          .then((res) => {
            const tracker = inFlightSetsRef.current.get(localId);
            inFlightSetsRef.current.delete(localId);

            if (tracker?.deleted) {
              const delReq: SetDeletePayload = {
                type: 'delete_set',
                entryId: localId,
                tab: res.tab,
                row: res.row,
                date: payload.date,
                exercise: payload.exercise,
                sets: payload.sets,
                reps: payload.reps,
                weight: payload.weight,
              };
              void postSetDelete(settings.apiUrl, delReq).catch((err) => {
                if (!isLegacyUnsupportedEndpointError(err)) enqueueMiscSync(delReq);
              });
              return;
            }

            if (tracker?.updatedPayload) {
              const updReq: SetUpdatePayload = {
                type: 'update_set',
                entryId: localId,
                tab: res.tab,
                row: res.row,
                previousDate: payload.date,
                previousExercise: payload.exercise,
                previousSets: payload.sets,
                previousReps: payload.reps,
                previousWeight: payload.weight,
                set: tracker.updatedPayload,
              };
              void postSetUpdate(settings.apiUrl, updReq)
                .then((uRes) => {
                  setSessionLog((prev) =>
                    prev.map((e) =>
                      e.localId === localId
                        ? {
                            ...e,
                            status: 'synced',
                            tab: uRes.tab ?? res.tab,
                            row: uRes.row ?? res.row,
                            lastError: undefined,
                          }
                        : e
                    )
                  );
                })
                .catch(() => enqueueMiscSync(updReq, localId));
              return;
            }

            setSessionLog((prev) =>
              prev.map((entry) =>
                entry.localId === localId
                  ? {
                      ...entry,
                      status: 'synced',
                      tab: res.tab,
                      row: res.row,
                      lastError: undefined,
                    }
                  : entry
              )
            );
            showToast(
              prBanner ?? (res.tab ? `Logged to ${res.tab}` : 'Logged to Google Sheets'),
              'success'
            );
          })
          .catch((err) => {
            const tracker = inFlightSetsRef.current.get(localId);
            inFlightSetsRef.current.delete(localId);
            if (tracker?.deleted) return;

            const latestPayload = tracker?.updatedPayload ?? payload;
            const msg = err instanceof Error ? err.message : 'Network error';
            setOfflineQueue((prev) => [
              ...prev,
              { localId, queuedAt: new Date().toISOString(), payload: latestPayload },
            ]);
            setSessionLog((prev) =>
              prev.map((entry) =>
                entry.localId === localId
                  ? { ...entry, status: 'pending', lastError: msg }
                  : entry
              )
            );
            showToast('Sync failed — saved offline to retry', 'warning');
          });
      }
    },
    [
      enqueueMiscSync,
      exercisePrefs,
      handleQueueDraftChange,
      prRecordsByExercise,
      queue,
      settings,
      showToast,
      startRestTimer,
    ]
  );

  const latestWeight = useMemo<WeightLogEntry | null>(() => {
    const localLatest = weightLog[0] ?? null;
    const sheetLatest = weeklyStats?.latestWeight ?? null;
    if (localLatest && sheetLatest) {
      return localLatest.date >= sheetLatest.date
        ? localLatest
        : {
            date: sheetLatest.date,
            weight: sheetLatest.weight,
            loggedAt: sheetLatest.date,
            status: 'synced',
          };
    }
    if (localLatest) return localLatest;
    if (sheetLatest) {
      return {
        date: sheetLatest.date,
        weight: sheetLatest.weight,
        loggedAt: sheetLatest.date,
        status: 'synced',
      };
    }
    return null;
  }, [weightLog, weeklyStats?.latestWeight]);

  const currentWeightLb =
    latestWeight?.weight ?? settings.defaultBodyWeightLb ?? DEFAULT_BODY_WEIGHT_LB;
  const todayWeightLogged = latestWeight?.date === todayIso;

  // Promote any "Local" (status === 'mock') logs into pending sync queues when a Sheet URL is connected
  const promoteLocalLogsForCloudSync = useCallback((): number => {
    let promoted = 0;

    const curMeals = loadNutritionLog();
    const localMeals = curMeals.filter((m) => m.status === 'mock');
    if (localMeals.length > 0) {
      const existingOffline = loadOfflineNutrition();
      const offlineIds = new Set(existingOffline.map((o) => o.localId));
      const newOfflineMeals: OfflineNutritionEntry[] = [...existingOffline];
      for (const m of localMeals) {
        if (!offlineIds.has(m.localId)) {
          promoted += 1;
          newOfflineMeals.push({
            localId: m.localId,
            queuedAt: new Date().toISOString(),
            payload: { ...m.payload, entryId: m.payload.entryId ?? m.localId },
          });
        }
      }
      saveOfflineNutrition(newOfflineMeals);
      setOfflineNutrition(newOfflineMeals);
      setNutritionLog((prev) =>
        prev.map((m) => (m.status === 'mock' ? { ...m, status: 'pending', tab: undefined } : m))
      );
    }

    const curSets = loadSessionLog();
    const localSets = curSets.filter((s) => s.status === 'mock');
    if (localSets.length > 0) {
      const existingOfflineSets = loadOfflineQueue();
      const setIds = new Set(existingOfflineSets.map((o) => o.localId));
      const newOfflineSets: OfflineQueueEntry[] = [...existingOfflineSets];
      for (const s of localSets) {
        if (!setIds.has(s.localId)) {
          promoted += 1;
          newOfflineSets.push({
            localId: s.localId,
            queuedAt: new Date().toISOString(),
            payload: s.payload,
          });
        }
      }
      saveOfflineQueue(newOfflineSets);
      setOfflineQueue(newOfflineSets);
      setSessionLog((prev) =>
        prev.map((s) => (s.status === 'mock' ? { ...s, status: 'pending', tab: undefined } : s))
      );
    }

    const newMisc: OfflineMiscEntry[] = [...loadOfflineMisc()];
    let miscChanged = false;
    const existingWeightDates = new Set<string>();
    const existingStepDates = new Set<string>();
    const existingActivityIds = new Set<string>();
    for (const m of newMisc) {
      if (m.payload.type === 'weight') existingWeightDates.add(m.payload.date);
      else if (m.payload.type === 'steps') existingStepDates.add(m.payload.date);
      else if (m.payload.type === 'activity') {
        if (m.localId) existingActivityIds.add(m.localId);
        if (m.payload.entryId) existingActivityIds.add(m.payload.entryId);
      }
    }

    let weightsPromoted = false;
    for (const w of loadWeightLog()) {
      if (w.status === 'mock') {
        weightsPromoted = true;
        if (!existingWeightDates.has(w.date)) {
          existingWeightDates.add(w.date);
          promoted += 1;
          miscChanged = true;
          newMisc.push({
            id: makeLocalId(),
            queuedAt: new Date().toISOString(),
            payload: { type: 'weight', date: w.date, weight: w.weight, notes: w.notes ?? '' },
          });
        }
      }
    }
    if (weightsPromoted) {
      setWeightLog((prev) =>
        prev.map((w) => (w.status === 'mock' ? { ...w, status: 'pending' } : w))
      );
    }

    const stepsMap = loadStepsLog();
    let stepsChanged = false;
    for (const dateKey of Object.keys(stepsMap)) {
      const st = stepsMap[dateKey];
      if (st?.status === 'mock' && st.steps > 0) {
        stepsChanged = true;
        if (!existingStepDates.has(st.date)) {
          existingStepDates.add(st.date);
          promoted += 1;
          miscChanged = true;
          newMisc.push({
            id: makeLocalId(),
            queuedAt: new Date().toISOString(),
            payload: {
              type: 'steps',
              date: st.date,
              steps: st.steps,
              caloriesBurned: st.caloriesBurned,
              weightUsed: currentWeightLb,
              source: 'manual',
            },
          });
        }
      }
    }
    if (stepsChanged) {
      setStepsByDate((prev) => {
        const next = { ...prev };
        for (const k of Object.keys(next)) {
          if (next[k]?.status === 'mock') next[k] = { ...next[k], status: 'pending' };
        }
        return next;
      });
    }

    const acts = loadActivityBurnLog();
    let actsChanged = false;
    for (const a of acts) {
      if (a.status === 'mock') {
        actsChanged = true;
        const id = a.payload.entryId ?? a.localId;
        if (!existingActivityIds.has(a.localId) && !existingActivityIds.has(id)) {
          existingActivityIds.add(a.localId);
          existingActivityIds.add(id);
          promoted += 1;
          miscChanged = true;
          newMisc.push({
            id: makeLocalId(),
            localId: a.localId,
            queuedAt: new Date().toISOString(),
            payload: { ...a.payload, entryId: id },
          });
        }
      }
    }
    if (actsChanged) {
      setActivityBurnLog((prev) =>
        prev.map((a) => (a.status === 'mock' ? { ...a, status: 'pending' } : a))
      );
    }

    if (miscChanged) {
      saveOfflineMisc(newMisc);
      setOfflineMisc(newMisc);
    }

    return promoted;
  }, [currentWeightLb]);

  const handleSaveSettings = useCallback(
    (next: AppSettings) => {
      const trimmedNext = next.apiUrl.trim();
      const urlChanged =
        trimmedNext !== settings.apiUrl.trim() ||
        (next.apiSecret ?? '') !== (settings.apiSecret ?? '');
      const targetsChanged =
        next.calorieTarget !== settings.calorieTarget ||
        next.proteinTarget !== settings.proteinTarget;
      setSettings(next);
      saveSettings(next);
      showToast(
        trimmedNext === '' ? 'Settings saved (Local Mode)' : 'Settings saved',
        'success'
      );
      if (trimmedNext) {
        const promoted = promoteLocalLogsForCloudSync();
        if (urlChanged) {
          void syncQueue(trimmedNext, true, {
            mergeLocalLibrary: true,
            skipTargetsRestore: targetsChanged,
            apiSecretOverride: next.apiSecret,
          }).then(() => {
            void retryOfflineQueue(false, trimmedNext);
          });
        } else {
          if (targetsChanged) {
            pushLibraryToCloud(
              savedMeals,
              customBarcodes,
              { calorieTarget: next.calorieTarget, proteinTarget: next.proteinTarget },
              trimmedNext
            );
          }
          if (promoted > 0) {
            void retryOfflineQueue(false, trimmedNext);
          }
        }
      } else if (urlChanged) {
        void syncQueue('', true);
      }
    },
    [
      customBarcodes,
      promoteLocalLogsForCloudSync,
      pushLibraryToCloud,
      retryOfflineQueue,
      savedMeals,
      settings.apiSecret,
      settings.apiUrl,
      settings.calorieTarget,
      settings.proteinTarget,
      showToast,
      syncQueue,
    ]
  );

  const handleTestSheetUrl = useCallback(
    (candidateUrl: string, candidateSecret?: string) => {
      const trimmed = candidateUrl.trim();
      if (!trimmed) return;
      const nextSecret =
        candidateSecret !== undefined ? candidateSecret.trim() : (settings.apiSecret ?? '');
      const nextSettings = { ...settings, apiUrl: trimmed, apiSecret: nextSecret };
      setSettings(nextSettings);
      saveSettings(nextSettings);
      promoteLocalLogsForCloudSync();
      void syncQueue(trimmed, true, {
        mergeLocalLibrary: true,
        apiSecretOverride: nextSecret,
      }).then(() => {
        void retryOfflineQueue(false, trimmed);
      });
    },
    [promoteLocalLogsForCloudSync, retryOfflineQueue, settings, syncQueue]
  );

  // Safe Clear Today: removes only today's already-synced entries from local view while preserving
  // multi-day history, streak, PRs, and unsent pending items!
  const handleClearSession = useCallback(() => {
    triggerHaptic(15, settings.hapticsEnabled);
    const nowToday = getTodayISO();
    setSessionLog((prev) =>
      prev.filter((e) => !(e.status === 'synced' && e.payload.date === nowToday))
    );
    showToast("Cleared today's synced sets from view", 'info');
  }, [settings.hapticsEnabled, showToast]);

  const handleUpdateLift = useCallback(
    (localId: string, updatedPayload: LogSetPayload) => {
      triggerHaptic(12, settings.hapticsEnabled);
      const existing = sessionLog.find((e) => e.localId === localId);
      if (!existing) return;

      const finalPayload: LogSetPayload = {
        ...updatedPayload,
        entryId: existing.payload.entryId ?? localId,
      };
      const mock = settings.apiUrl.trim() === '';

      setSessionLog((prev) =>
        prev.map((e) =>
          e.localId === localId
            ? {
                ...e,
                payload: finalPayload,
                status: mock ? 'mock' : e.status === 'synced' ? 'pending' : e.status,
              }
            : e
        )
      );

      if (mock) {
        showToast(`Updated "${finalPayload.exercise}"`, 'success');
        return;
      }

      // Guard against racing an in-flight create POST
      const inFlight = inFlightSetsRef.current.get(localId);
      if (inFlight) {
        inFlight.updatedPayload = finalPayload;
        showToast(`Updated "${finalPayload.exercise}"`, 'success');
        return;
      }

      const queuedOffline = offlineQueue.some((o) => o.localId === localId);
      if (queuedOffline) {
        setOfflineQueue((prev) =>
          prev.map((o) => (o.localId === localId ? { ...o, payload: finalPayload } : o))
        );
        showToast(`Updated pending set "${finalPayload.exercise}"`, 'success');
        return;
      }

      const updateReq: SetUpdatePayload = {
        type: 'update_set',
        entryId: finalPayload.entryId ?? localId,
        tab: existing.tab,
        row: existing.row,
        previousDate: existing.payload.date,
        previousExercise: existing.payload.exercise,
        previousSets: existing.payload.sets,
        previousReps: existing.payload.reps,
        previousWeight: existing.payload.weight,
        set: finalPayload,
      };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(updateReq, localId);
        showToast('Offline — set edit queued to sync', 'warning');
        return;
      }

      void postSetUpdate(settings.apiUrl, updateReq)
        .then((res) => {
          setSessionLog((prev) =>
            prev.map((e) =>
              e.localId === localId
                ? {
                    ...e,
                    status: 'synced',
                    tab: res.tab ?? e.tab,
                    row: res.row ?? e.row,
                    lastError: undefined,
                  }
                : e
            )
          );
          showToast(`Updated "${finalPayload.exercise}"`, 'success');
        })
        .catch((err) => {
          if (isLegacyUnsupportedEndpointError(err)) {
            setSessionLog((prev) =>
              prev.map((e) => (e.localId === localId ? { ...e, status: 'synced' } : e))
            );
            showToast('Updated locally (redeploy Code.gs to sync set edits)', 'info');
          } else {
            enqueueMiscSync(updateReq, localId);
            showToast('Updated locally — queued to sync', 'warning');
          }
        });
    },
    [
      enqueueMiscSync,
      offlineQueue,
      sessionLog,
      settings.apiUrl,
      settings.hapticsEnabled,
      showToast,
    ]
  );

  const handleDeleteLift = useCallback(
    (localId: string) => {
      triggerHaptic(12, settings.hapticsEnabled);
      const target = sessionLog.find((e) => e.localId === localId);
      const wasUnsentOffline = offlineQueue.some((o) => o.localId === localId);

      setSessionLog((prev) => prev.filter((e) => e.localId !== localId));
      setOfflineQueue((prev) => prev.filter((o) => o.localId !== localId));
      setOfflineMisc((prev) => prev.filter((m) => m.localId !== localId));

      const inFlight = inFlightSetsRef.current.get(localId);
      if (inFlight) {
        inFlight.deleted = true;
        showToast('Removed workout set', 'info');
        return;
      }

      if (target) {
        const identityKey = makeLiftIdentityKey({
          entryId: target.payload.entryId ?? target.localId,
          tab: target.tab,
          row: target.row,
          date: target.payload.date,
          exercise: target.payload.exercise,
          sets: target.payload.sets,
          reps: target.payload.reps,
          weight: target.payload.weight,
        });
        setDeletedLiftKeys((prev) => Array.from(new Set([...prev, identityKey])));

        const trimmed = settings.apiUrl.trim();
        if (trimmed && !wasUnsentOffline) {
          const delPayload: SetDeletePayload = {
            type: 'delete_set',
            entryId: target.payload.entryId ?? target.localId,
            tab: target.tab,
            row: target.row,
            date: target.payload.date,
            exercise: target.payload.exercise,
            sets: target.payload.sets,
            reps: target.payload.reps,
            weight: target.payload.weight,
          };

          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            enqueueMiscSync(delPayload);
          } else {
            void postSetDelete(trimmed, delPayload).catch((err) => {
              if (!isLegacyUnsupportedEndpointError(err)) {
                enqueueMiscSync(delPayload);
              }
            });
          }
        }
      }

      showToast('Removed workout set', 'info');
    },
    [enqueueMiscSync, offlineQueue, sessionLog, settings.apiUrl, settings.hapticsEnabled, showToast]
  );

  const handleLogMeal = useCallback(
    (
      rawPayload: NutritionLogPayload,
      options?: { customSuccessToast?: string; silentCue?: boolean; silentToast?: boolean }
    ) => {
      if (!options?.silentCue) {
        unlockAudio();
        playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);
      }

      const localId = makeLocalId();
      const payload: NutritionLogPayload = {
        ...rawPayload,
        entryId: localId,
      };
      const mock = settings.apiUrl.trim() === '';
      const initialEntry: NutritionLogEntry = {
        localId,
        loggedAt: new Date().toISOString(),
        payload,
        status: mock ? 'mock' : 'pending',
        tab: mock ? 'Mock Mode' : undefined,
      };
      setNutritionLog((prev) => [initialEntry, ...prev]);
      applyDailyNutritionDelta(payload.date, {
        calories: payload.calories,
        protein: payload.protein,
        carbs: payload.carbs,
        fat: payload.fat,
        meals: 1,
      });

      if (mock) {
        if (!options?.silentToast) {
          showToast(
            options?.customSuccessToast ?? `Logged ${payload.calories} kcal`,
            'success'
          );
        }
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setOfflineNutrition((prev) => [
          ...prev,
          { localId, queuedAt: new Date().toISOString(), payload },
        ]);
        if (!options?.silentToast) showToast('Offline — meal saved locally to retry', 'warning');
        return;
      }

      if (!options?.silentToast) {
        showToast(
          options?.customSuccessToast ?? `Logging ${payload.name}...`,
          options?.customSuccessToast ? 'success' : 'info'
        );
      }

      inFlightMealsRef.current.set(localId, { previousSnapshot: payload });
      void postNutritionLog(settings.apiUrl, payload)
        .then((res) => {
          const tracker = inFlightMealsRef.current.get(localId);
          inFlightMealsRef.current.delete(localId);

          if (tracker?.deleted) {
            const delReq: NutritionDeletePayload = {
              type: 'delete_nutrition',
              entryId: localId,
              row: res.row,
              date: payload.date,
              name: payload.name,
              calories: payload.calories,
              time: payload.time,
            };
            void postNutritionDelete(settings.apiUrl, delReq).catch((err) => {
              if (!isLegacyUnsupportedEndpointError(err)) enqueueMiscSync(delReq);
            });
            return;
          }

          if (tracker?.updatedPayload) {
            const updReq: NutritionUpdatePayload = {
              type: 'update_nutrition',
              entryId: localId,
              row: res.row,
              previousDate: payload.date,
              previousName: payload.name,
              previousCalories: payload.calories,
              meal: tracker.updatedPayload,
            };
            void postNutritionUpdate(settings.apiUrl, updReq)
              .then((uRes) => {
                setNutritionLog((prev) =>
                  prev.map((e) =>
                    e.localId === localId
                      ? {
                          ...e,
                          status: 'synced',
                          tab: res.tab,
                          row: uRes.row ?? res.row,
                          lastError: undefined,
                        }
                      : e
                  )
                );
              })
              .catch(() => enqueueMiscSync(updReq, localId));
            return;
          }

          setNutritionLog((prev) =>
            prev.map((entry) =>
              entry.localId === localId
                ? {
                    ...entry,
                    status: 'synced',
                    tab: res.tab,
                    row: res.row,
                    lastError: undefined,
                  }
                : entry
            )
          );
          if (!options?.silentToast) {
            showToast(
              options?.customSuccessToast ??
                (res.tab ? `Logged to ${res.tab}` : `Logged ${payload.calories} kcal`),
              'success'
            );
          }
        })
        .catch((err) => {
          const tracker = inFlightMealsRef.current.get(localId);
          inFlightMealsRef.current.delete(localId);
          if (tracker?.deleted) return;

          const latestMeal = tracker?.updatedPayload ?? payload;
          const msg = err instanceof Error ? err.message : 'Network error';
          setOfflineNutrition((prev) => [
            ...prev,
            { localId, queuedAt: new Date().toISOString(), payload: latestMeal },
          ]);
          setNutritionLog((prev) =>
            prev.map((entry) =>
              entry.localId === localId
                ? { ...entry, status: 'pending', lastError: msg }
                : entry
            )
          );
          if (!options?.silentToast) showToast('Meal sync failed — saved offline to retry', 'warning');
        });
    },
    [
      applyDailyNutritionDelta,
      enqueueMiscSync,
      settings.apiUrl,
      settings.hapticsEnabled,
      settings.soundEnabled,
      showToast,
    ]
  );

  const handleUpdateMeal = useCallback(
    (localId: string, updatedPayload: NutritionLogPayload) => {
      triggerHaptic(12, settings.hapticsEnabled);
      const existing = nutritionLog.find((e) => e.localId === localId);
      if (!existing) return;

      const finalPayload: NutritionLogPayload = {
        ...updatedPayload,
        entryId: existing.payload.entryId ?? localId,
      };
      const mock = settings.apiUrl.trim() === '';

      setNutritionLog((prev) =>
        prev.map((e) =>
          e.localId === localId
            ? {
                ...e,
                payload: finalPayload,
                status: mock ? 'mock' : e.status === 'synced' ? 'pending' : e.status,
              }
            : e
        )
      );

      if (existing.payload.date !== finalPayload.date) {
        applyDailyNutritionDelta(existing.payload.date, {
          calories: -existing.payload.calories,
          protein: -existing.payload.protein,
          carbs: -existing.payload.carbs,
          fat: -existing.payload.fat,
          meals: -1,
        });
        applyDailyNutritionDelta(finalPayload.date, {
          calories: finalPayload.calories,
          protein: finalPayload.protein,
          carbs: finalPayload.carbs,
          fat: finalPayload.fat,
          meals: 1,
        });
      } else {
        applyDailyNutritionDelta(finalPayload.date, {
          calories: finalPayload.calories - existing.payload.calories,
          protein: finalPayload.protein - existing.payload.protein,
          carbs: finalPayload.carbs - existing.payload.carbs,
          fat: finalPayload.fat - existing.payload.fat,
          meals: 0,
        });
      }

      if (mock) {
        showToast(`Updated "${finalPayload.name}"`, 'success');
        return;
      }

      // Guard against racing an in-flight create POST
      const inFlight = inFlightMealsRef.current.get(localId);
      if (inFlight) {
        inFlight.updatedPayload = finalPayload;
        showToast(`Updated "${finalPayload.name}"`, 'success');
        return;
      }

      const queuedOffline = offlineNutrition.some((o) => o.localId === localId);
      if (queuedOffline) {
        setOfflineNutrition((prev) =>
          prev.map((o) => (o.localId === localId ? { ...o, payload: finalPayload } : o))
        );
        showToast(`Updated pending meal "${finalPayload.name}"`, 'success');
        return;
      }

      const updateReq: NutritionUpdatePayload = {
        type: 'update_nutrition',
        entryId: finalPayload.entryId ?? localId,
        row: existing.row,
        previousDate: existing.payload.date,
        previousName: existing.payload.name,
        previousCalories: existing.payload.calories,
        meal: finalPayload,
      };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(updateReq, localId);
        showToast('Offline — meal edit queued to sync', 'warning');
        return;
      }

      void postNutritionUpdate(settings.apiUrl, updateReq)
        .then((res) => {
          setNutritionLog((prev) =>
            prev.map((e) =>
              e.localId === localId
                ? { ...e, status: 'synced', row: res.row ?? e.row, lastError: undefined }
                : e
            )
          );
          showToast(`Updated "${finalPayload.name}"`, 'success');
        })
        .catch((err) => {
          if (isLegacyUnsupportedEndpointError(err)) {
            setNutritionLog((prev) =>
              prev.map((e) => (e.localId === localId ? { ...e, status: 'synced' } : e))
            );
            showToast('Updated locally (redeploy Code.gs to sync edits)', 'info');
          } else {
            enqueueMiscSync(updateReq, localId);
            showToast('Updated locally — queued to sync', 'warning');
          }
        });
    },
    [
      applyDailyNutritionDelta,
      enqueueMiscSync,
      nutritionLog,
      offlineNutrition,
      settings.apiUrl,
      settings.hapticsEnabled,
      showToast,
    ]
  );

  const handleDeleteNutritionEntry = useCallback(
    (localId: string) => {
      triggerHaptic(12, settings.hapticsEnabled);
      const target = nutritionLog.find((e) => e.localId === localId);
      const wasUnsentOffline = offlineNutrition.some((o) => o.localId === localId);

      setNutritionLog((prev) => prev.filter((e) => e.localId !== localId));
      setOfflineNutrition((prev) => prev.filter((e) => e.localId !== localId));
      setOfflineMisc((prev) => prev.filter((m) => m.localId !== localId));

      if (target) {
        applyDailyNutritionDelta(target.payload.date, {
          calories: -target.payload.calories,
          protein: -target.payload.protein,
          carbs: -target.payload.carbs,
          fat: -target.payload.fat,
          meals: -1,
        });

        const inFlight = inFlightMealsRef.current.get(localId);
        if (inFlight) {
          inFlight.deleted = true;
          showToast('Removed meal', 'info');
          return;
        }

        const trimmed = settings.apiUrl.trim();
        if (trimmed && !wasUnsentOffline) {
          const delPayload: NutritionDeletePayload = {
            type: 'delete_nutrition',
            entryId: target.payload.entryId ?? target.localId,
            row: target.row,
            date: target.payload.date,
            name: target.payload.name,
            calories: target.payload.calories,
            time: target.payload.time,
          };

          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            enqueueMiscSync(delPayload);
          } else {
            void postNutritionDelete(trimmed, delPayload).catch((err) => {
              if (!isLegacyUnsupportedEndpointError(err)) {
                enqueueMiscSync(delPayload);
              }
            });
          }
        }
      }

      showToast('Removed meal', 'info');
    },
    [
      applyDailyNutritionDelta,
      enqueueMiscSync,
      nutritionLog,
      offlineNutrition,
      settings.apiUrl,
      settings.hapticsEnabled,
      showToast,
    ]
  );

  const handleSaveMeal = useCallback(
    (mealData: Omit<SavedMeal, 'id' | 'createdAt' | 'useCount'>) => {
      const cleanName = mealData.name.trim();
      if (!cleanName) return;
      triggerHaptic(12, settings.hapticsEnabled);
      const now = new Date().toISOString();
      let updatedExisting = false;

      setSavedMeals((prev) => {
        const idx = prev.findIndex(
          (m) => m.name.trim().toLowerCase() === cleanName.toLowerCase()
        );
        let next: SavedMeal[];
        if (idx >= 0) {
          updatedExisting = true;
          next = [...prev];
          next[idx] = { ...next[idx], ...mealData, name: cleanName };
        } else {
          const created: SavedMeal = {
            ...mealData,
            name: cleanName,
            id: makeLocalId(),
            createdAt: now,
            useCount: 0,
          };
          next = [created, ...prev];
        }
        pushLibraryToCloud(next, customBarcodes);
        return next;
      });

      showToast(
        updatedExisting
          ? `Updated "${cleanName}" in Quick Meals`
          : `Saved "${cleanName}" to Quick Meals`,
        'success'
      );
    },
    [customBarcodes, pushLibraryToCloud, settings.hapticsEnabled, showToast]
  );

  const handleDeleteSavedMeal = useCallback(
    (id: string) => {
      triggerHaptic(12, settings.hapticsEnabled);
      setSavedMeals((prev) => {
        const next = prev.filter((m) => m.id !== id);
        pushLibraryToCloud(next, customBarcodes);
        return next;
      });
      showToast('Removed from Quick Meals', 'info');
    },
    [customBarcodes, pushLibraryToCloud, settings.hapticsEnabled, showToast]
  );

  const handleQuickLogSavedMeal = useCallback(
    (saved: SavedMeal, multiplier = 1) => {
      const safeMult = multiplier > 0 ? multiplier : 1;
      const timeLabel = new Date().toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      });
      const payload: NutritionLogPayload = {
        type: 'nutrition',
        date: selectedNutritionDate || getTodayISO(),
        time: timeLabel,
        meal: saved.meal,
        name: saved.name,
        calories: Math.round(saved.calories * safeMult),
        protein: Math.round(saved.protein * safeMult * 10) / 10,
        carbs: Math.round(saved.carbs * safeMult * 10) / 10,
        fat: Math.round(saved.fat * safeMult * 10) / 10,
        ...(saved.fiber && saved.fiber > 0
          ? { fiber: Math.round(saved.fiber * safeMult * 10) / 10 }
          : {}),
        servingLabel:
          safeMult !== 1 ? `${safeMult} × ${saved.servingLabel}` : saved.servingLabel,
        source: 'saved',
        notes: saved.notes,
      };

      const now = new Date().toISOString();
      setSavedMeals((prev) =>
        prev.map((m) =>
          m.id === saved.id ? { ...m, useCount: m.useCount + 1, lastUsedAt: now } : m
        )
      );

      handleLogMeal(payload);
    },
    [handleLogMeal, selectedNutritionDate]
  );

  const handleRepeatMealToday = useCallback(
    (entry: NutritionLogEntry) => {
      const today = getTodayISO();
      const timeLabel = new Date().toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      });
      const payload: NutritionLogPayload = {
        type: 'nutrition',
        date: today,
        time: timeLabel,
        meal: entry.payload.meal,
        name: entry.payload.name,
        calories: entry.payload.calories,
        protein: entry.payload.protein,
        carbs: entry.payload.carbs,
        fat: entry.payload.fat,
        ...(entry.payload.fiber ? { fiber: entry.payload.fiber } : {}),
        ...(entry.payload.sodium ? { sodium: entry.payload.sodium } : {}),
        servingLabel: entry.payload.servingLabel,
        source: entry.payload.source,
        barcode: entry.payload.barcode,
        notes: entry.payload.notes,
      };
      const isFromPastDay = selectedNutritionDate !== today;
      handleLogMeal(payload, {
        customSuccessToast: isFromPastDay
          ? `Logged "${entry.payload.name}" to Today (${entry.payload.calories} kcal)`
          : `Logged "${entry.payload.name}" again (${entry.payload.calories} kcal)`,
      });
    },
    [handleLogMeal, selectedNutritionDate]
  );

  // Copy a whole day's or a single meal's logged items onto a target date
  const handleCopyMeals = useCallback(
    (sourceEntries: NutritionLogEntry[], targetDate: string, label: string) => {
      if (sourceEntries.length === 0) {
        showToast('No meals to copy', 'info');
        return;
      }
      const timeLabel = new Date().toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      });
      sourceEntries.forEach((entry) => {
        handleLogMeal(
          {
            ...entry.payload,
            entryId: undefined,
            date: targetDate,
            time: timeLabel,
          },
          { silentCue: true, silentToast: true }
        );
      });
      triggerHaptic(12, settings.hapticsEnabled);
      showToast(
        `Copied ${sourceEntries.length} item${sourceEntries.length === 1 ? '' : 's'} to ${label}`,
        'success'
      );
    },
    [handleLogMeal, settings.hapticsEnabled, showToast]
  );

  const handleCopyDayMeals = useCallback(
    (sourceDate: string, targetDate: string) => {
      const sourceEntries = nutritionLog.filter((e) => e.payload.date === sourceDate);
      const label = targetDate === getTodayISO() ? 'Today' : targetDate;
      handleCopyMeals(sourceEntries, targetDate, label);
    },
    [handleCopyMeals, nutritionLog]
  );

  const handleCopyMealToDate = useCallback(
    (sourceDate: string, meal: MealCategory, targetDate: string) => {
      const sourceEntries = nutritionLog.filter(
        (e) => e.payload.date === sourceDate && e.payload.meal === meal
      );
      const label = `${meal} on ${targetDate === getTodayISO() ? 'Today' : targetDate}`;
      handleCopyMeals(sourceEntries, targetDate, label);
    },
    [handleCopyMeals, nutritionLog]
  );

  const handleSetWater = useCallback((dateIso: string, totalOz: number) => {
    setWaterByDate((prev) => {
      const next = { ...prev };
      const safe = Math.max(0, Math.round(totalOz * 10) / 10);
      if (safe <= 0) {
        delete next[dateIso];
      } else {
        next[dateIso] = safe;
      }
      return next;
    });
  }, []);

  const handleLogMedication = useCallback(
    (payload: Omit<MedicationLogPayload, 'type'>) => {
      triggerHaptic(15, settings.hapticsEnabled);
      const mock = settings.apiUrl.trim() === '';
      const entryId = payload.entryId ?? `med-${makeLocalId()}`;
      const fullPayload: MedicationLogPayload = {
        ...payload,
        type: 'medication',
        entryId,
      };
      const newEntry: MedicationLogEntry = {
        localId: entryId,
        loggedAt: new Date().toISOString(),
        payload: fullPayload,
        status: mock ? 'mock' : 'pending',
      };
      setMedicationLog((prev) => [newEntry, ...prev]);

      if (mock) {
        showToast(`Logged ${fullPayload.medication} ${fullPayload.doseMg} mg`, 'success');
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(fullPayload, entryId);
        showToast('Offline — dose queued to sync', 'warning');
        return;
      }
      void postMiscSyncPayload(settings.apiUrl, fullPayload)
        .then(() => {
          setMedicationLog((prev) =>
            prev.map((e) => (e.localId === entryId ? { ...e, status: 'synced' } : e))
          );
          showToast(`Logged ${fullPayload.medication} ${fullPayload.doseMg} mg`, 'success');
        })
        .catch(() => {
          enqueueMiscSync(fullPayload, entryId);
          showToast('Saved dose offline — will retry online', 'warning');
        });
    },
    [enqueueMiscSync, settings.apiUrl, settings.hapticsEnabled, showToast]
  );

  const handleDeleteMedication = useCallback(
    (entry: MedicationLogEntry) => {
      triggerHaptic(10, settings.hapticsEnabled);
      const mock = settings.apiUrl.trim() === '';
      const entryId = entry.payload.entryId ?? entry.localId;
      setMedicationLog((prev) => prev.filter((m) => m.localId !== entry.localId));
      // Legacy doses read from the Dashboard summary are hidden locally so sync doesn't re-add them.
      if (entryId.startsWith('sheet-legacy-')) {
        saveDeletedMedicationImports([...loadDeletedMedicationImports(), entryId]);
        showToast('Imported dose removed', 'info');
        return;
      }
      if (mock || entry.status === 'mock') {
        showToast('Dose removed', 'info');
        return;
      }
      const delPayload = {
        type: 'delete_medication' as const,
        entryId: entry.payload.entryId ?? entry.localId,
        row: entry.row,
        date: entry.payload.date,
        medication: entry.payload.medication,
        doseMg: entry.payload.doseMg,
      };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(delPayload);
        showToast('Dose removed — deletion queued', 'info');
        return;
      }
      void postMiscSyncPayload(settings.apiUrl, delPayload).catch((err) => {
        if (!isLegacyUnsupportedEndpointError(err)) enqueueMiscSync(delPayload);
      });
      showToast('Dose removed', 'info');
    },
    [enqueueMiscSync, settings.apiUrl, settings.hapticsEnabled, showToast]
  );

  const handleSaveCustomBarcode = useCallback(
    (customProd: BarcodeProduct, showToastNotification = true) => {
      triggerHaptic(12, settings.hapticsEnabled);
      saveCustomBarcodeProduct(customProd);
      setCustomBarcodes((prev) => {
        const next = { ...prev, [customProd.barcode]: customProd };
        pushLibraryToCloud(savedMeals, next);
        return next;
      });
      if (showToastNotification) {
        showToast(`Saved nutrition for barcode ${customProd.barcode}`, 'success');
      }
    },
    [pushLibraryToCloud, savedMeals, settings.hapticsEnabled, showToast]
  );

  // Workout Templates & In-App Queue Builder handlers
  const handleAddExerciseToQueue = useCallback(
    (
      itemData: Omit<QueueItem, 'id' | 'row'>,
      options: { unit: WeightUnit; rawWeight: number }
    ) => {
      const cleanExercise = itemData.exercise.trim();
      if (!cleanExercise) return;

      triggerHaptic(14, settings.hapticsEnabled);
      const newId = `Q-${makeLocalId()}`;
      const newItem: QueueItem = {
        id: newId,
        date: getTodayISO(),
        muscleGroup: itemData.muscleGroup || 'Other',
        exercise: cleanExercise,
        sets: Math.max(1, Math.round(itemData.sets)),
        reps: Math.max(1, Math.round(itemData.reps)),
        weight: Math.max(0, round1(itemData.weight)),
        notes: itemData.notes ?? '',
      };

      handleSaveExerciseUnitPref(cleanExercise, options.unit);
      if (options.unit === 'kg') {
        handleQueueDraftChange(newId, {
          weight: Math.max(0, round1(options.rawWeight)),
          reps: newItem.reps,
          sets: newItem.sets,
          unit: 'kg',
          rir: '',
          notes: newItem.notes ?? '',
          completedSets: [],
          updatedAt: new Date().toISOString(),
        });
      }

      const nextQueue = [...queue, newItem];
      queueMutationEpochRef.current += 1;
      setQueue(nextQueue);
      pushQueueToCloud(nextQueue);

      setExercises((prev) => {
        if (prev.some((e) => e.trim().toLowerCase() === cleanExercise.toLowerCase())) {
          return prev;
        }
        return [...prev, cleanExercise].sort((a, b) => a.localeCompare(b));
      });

      setActiveTab('queue');
      showToast(
        `Added "${cleanExercise}" to Queue (${newItem.sets}×${newItem.reps})`,
        'success'
      );
    },
    [
      handleQueueDraftChange,
      handleSaveExerciseUnitPref,
      pushQueueToCloud,
      queue,
      settings.hapticsEnabled,
      showToast,
    ]
  );

  const handleMoveQueueItem = useCallback(
    (queueItemId: string, direction: 'up' | 'down') => {
      const idx = queue.findIndex((q) => q.id === queueItemId);
      if (idx === -1) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= queue.length) return;
      const nextQueue = [...queue];
      const temp = nextQueue[idx];
      nextQueue[idx] = nextQueue[swapIdx];
      nextQueue[swapIdx] = temp;
      queueMutationEpochRef.current += 1;
      setQueue(nextQueue);
      pushQueueToCloud(nextQueue);
    },
    [pushQueueToCloud, queue]
  );

  const handleReorderQueue = useCallback(
    (nextIds: string[]) => {
      const byId = new Map(queue.map((item) => [item.id, item]));
      const nextQueue: QueueItem[] = [];
      for (const id of nextIds) {
        const item = byId.get(id);
        if (item) nextQueue.push(item);
      }
      if (nextQueue.length !== queue.length) return;
      queueMutationEpochRef.current += 1;
      setQueue(nextQueue);
      pushQueueToCloud(nextQueue);
    },
    [pushQueueToCloud, queue]
  );

  const handleToggleSupersetWithNext = useCallback(
    (queueItemId: string) => {
      const idx = queue.findIndex((q) => q.id === queueItemId);
      if (idx === -1 || idx >= queue.length - 1) return;
      const a = queue[idx];
      const b = queue[idx + 1];
      const nextQueue = [...queue];

      if (a.supersetGroup && a.supersetGroup === b.supersetGroup) {
        nextQueue[idx] = { ...a, supersetGroup: undefined };
        nextQueue[idx + 1] = { ...b, supersetGroup: undefined };
        showToast('Unlinked superset', 'info');
      } else {
        const groupId = `ss-${makeLocalId()}`;
        nextQueue[idx] = { ...a, supersetGroup: groupId };
        nextQueue[idx + 1] = { ...b, supersetGroup: groupId };
        showToast(`Linked ${a.exercise} + ${b.exercise} as Superset`, 'success');
      }
      queueMutationEpochRef.current += 1;
      setQueue(nextQueue);
    },
    [queue, showToast]
  );

  const handleRemoveQueueItem = useCallback(
    (queueItemId: string) => {
      const target = queue.find((item) => item.id === queueItemId);
      const nextQueue = queue.filter((item) => item.id !== queueItemId);
      queueMutationEpochRef.current += 1;
      setQueue(nextQueue);
      handleQueueDraftChange(queueItemId, null);
      pushQueueToCloud(nextQueue);
      showToast(
        target ? `Removed "${target.exercise}" from Queue` : 'Removed from Queue',
        'info'
      );
    },
    [handleQueueDraftChange, pushQueueToCloud, queue, showToast]
  );

  const handleLoadQueueItems = useCallback(
    (items: WorkoutTemplateItem[], mode: 'replace' | 'append', label: string) => {
      const today = getTodayISO();
      const createdItems: QueueItem[] = items.map((it) => ({
        id: `Q-${makeLocalId()}`,
        date: today,
        muscleGroup: it.muscleGroup,
        exercise: it.exercise,
        sets: it.sets,
        reps: it.reps,
        weight: it.weight,
        notes: it.notes ?? '',
      }));

      const nextQueue = mode === 'append' ? [...queue, ...createdItems] : createdItems;
      queueMutationEpochRef.current += 1;
      if (mode === 'replace') {
        setQueueDrafts({});
      }
      setQueue(nextQueue);
      pushQueueToCloud(nextQueue);

      setExercises((prev) => {
        const merged = new Set(prev);
        for (const it of items) merged.add(it.exercise);
        return Array.from(merged);
      });

      showToast(`Loaded "${label}" (${createdItems.length} exercises)`, 'success');
    },
    [pushQueueToCloud, queue, showToast]
  );

  const handleSaveWorkoutTemplate = useCallback(
    (name: string, items: WorkoutTemplateItem[]) => {
      const created: WorkoutTemplate = {
        id: makeLocalId(),
        name: name.trim(),
        createdAt: new Date().toISOString(),
        items,
      };
      setWorkoutTemplates((prev) => [
        created,
        ...prev.filter((t) => t.name.trim().toLowerCase() !== created.name.toLowerCase()),
      ]);
      showToast(`Saved template "${created.name}"`, 'success');
    },
    [showToast]
  );

  const handleDeleteWorkoutTemplate = useCallback(
    (id: string) => {
      triggerHaptic(10, settings.hapticsEnabled);
      setWorkoutTemplates((prev) => prev.filter((t) => t.id !== id));
      showToast('Removed workout template', 'info');
    },
    [settings.hapticsEnabled, showToast]
  );

  const handleClearQueue = useCallback(() => {
    queueMutationEpochRef.current += 1;
    setQueue([]);
    setQueueDrafts({});
    pushQueueToCloud([]);
    showToast('Cleared active workout queue', 'info');
  }, [pushQueueToCloud, showToast]);

  const { handleExportBackup, handleImportBackup } = useBackup({
    settings,
    savedMeals,
    customBarcodes,
    nutritionLog,
    sessionLog,
    weightLog,
    stepsByDate,
    activityBurnLog,
    workoutTemplates,
    exercisePrefs,
    medicationLog,
    waterByDate,
    setSettings,
    setSavedMeals,
    setCustomBarcodes,
    setNutritionLog,
    setSessionLog,
    setWeightLog,
    setStepsByDate,
    setActivityBurnLog,
    setWorkoutTemplates,
    setExercisePrefs,
    setMedicationLog,
    setWaterByDate,
    pushLibraryToCloud,
    promoteLocalLogsForCloudSync,
    retryOfflineQueue,
    showToast,
  });

  const selectedDayStepsEntry = useMemo(() => {
    const local = stepsByDate[selectedNutritionDate];
    const sheet =
      weeklyStats?.todaySteps?.date === selectedNutritionDate ? weeklyStats.todaySteps : null;
    if (local && local.status !== 'synced') {
      return { steps: local.steps, caloriesBurned: local.caloriesBurned };
    }
    if (local && sheet) {
      return local.steps >= sheet.steps
        ? { steps: local.steps, caloriesBurned: local.caloriesBurned }
        : { steps: sheet.steps, caloriesBurned: sheet.caloriesBurned };
    }
    if (local) return { steps: local.steps, caloriesBurned: local.caloriesBurned };
    if (sheet) return { steps: sheet.steps, caloriesBurned: sheet.caloriesBurned };
    return { steps: 0, caloriesBurned: 0 };
  }, [stepsByDate, selectedNutritionDate, weeklyStats?.todaySteps]);

  const todayStepsEntry = useMemo(() => {
    const local = stepsByDate[todayIso];
    const sheet = weeklyStats?.todaySteps?.date === todayIso ? weeklyStats.todaySteps : null;
    if (local && local.status !== 'synced') {
      return { steps: local.steps, caloriesBurned: local.caloriesBurned };
    }
    if (local && sheet) {
      return local.steps >= sheet.steps
        ? { steps: local.steps, caloriesBurned: local.caloriesBurned }
        : { steps: sheet.steps, caloriesBurned: sheet.caloriesBurned };
    }
    if (local) return { steps: local.steps, caloriesBurned: local.caloriesBurned };
    if (sheet) return { steps: sheet.steps, caloriesBurned: sheet.caloriesBurned };
    return { steps: 0, caloriesBurned: 0 };
  }, [stepsByDate, todayIso, weeklyStats?.todaySteps]);

  const buildDayActivities = useCallback(
    (dateIso: string): ActivityBurnEntry[] => {
      const deletedSet = new Set(deletedActivityKeys);
      const localDay = activityBurnLog.filter((a) => a.payload.date === dateIso);
      const sheetActivities = weeklyStats?.todayActivities ?? [];
      if (sheetActivities.length === 0) return localDay;

      const merged = [...localDay];
      for (let i = 0; i < sheetActivities.length; i++) {
        const sa = sheetActivities[i];
        if (sa.date !== dateIso) continue;
        const idSig = sa.entryId ? `id:${sa.entryId}` : null;
        const valSig = makeActivitySignature(
          sa.date,
          sa.activity,
          sa.durationMinutes,
          sa.caloriesBurned
        );
        if ((idSig && deletedSet.has(idSig)) || deletedSet.has(valSig)) continue;

        const alreadyPresent = localDay.some(
          (l) =>
            (sa.entryId && (l.payload.entryId === sa.entryId || l.localId === sa.entryId)) ||
            (l.payload.activity === sa.activity &&
              l.payload.durationMinutes === sa.durationMinutes &&
              l.payload.caloriesBurned === sa.caloriesBurned)
        );
        if (!alreadyPresent) {
          merged.push({
            localId: sa.entryId || `sheet-act-${i}-${sa.activity}`,
            loggedAt: new Date().toISOString(),
            status: 'synced',
            row: sa.row,
            payload: {
              type: 'activity',
              entryId: sa.entryId,
              date: sa.date,
              activity: (sa.activity as ActivityBurnPayload['activity']) || 'Custom',
              durationMinutes: sa.durationMinutes,
              intensity: 'Moderate',
              caloriesBurned: sa.caloriesBurned,
              weightUsed: currentWeightLb,
              source: sa.source === 'ai' ? 'ai' : 'manual',
              notes: '',
            },
          });
        }
      }
      return merged;
    },
    [activityBurnLog, currentWeightLb, deletedActivityKeys, weeklyStats?.todayActivities]
  );

  const todayActivities = useMemo<ActivityBurnEntry[]>(
    () => buildDayActivities(todayIso),
    [buildDayActivities, todayIso]
  );
  const selectedDayActivities = useMemo<ActivityBurnEntry[]>(
    () => buildDayActivities(selectedNutritionDate),
    [buildDayActivities, selectedNutritionDate]
  );

  const selectedDaySheetSummary = useMemo(() => {
    if (isMockMode || locallyAuthoritativeDates.includes(selectedNutritionDate)) return null;
    return weeklyStats?.dailyNutrition?.find((d) => d.date === selectedNutritionDate) ?? null;
  }, [isMockMode, locallyAuthoritativeDates, selectedNutritionDate, weeklyStats?.dailyNutrition]);

  const todaySheetSummary = useMemo(() => {
    if (isMockMode || locallyAuthoritativeDates.includes(todayIso)) return null;
    return weeklyStats?.dailyNutrition?.find((d) => d.date === todayIso) ?? null;
  }, [isMockMode, locallyAuthoritativeDates, todayIso, weeklyStats?.dailyNutrition]);

  const handleLogWeight = useCallback(
    (weight: number, notes: string) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);
      const date = selectedNutritionDate || getTodayISO();
      const mock = settings.apiUrl.trim() === '';
      const weightPayload = { type: 'weight' as const, date, weight, notes };

      const newEntry: WeightLogEntry = {
        date,
        weight,
        notes,
        loggedAt: new Date().toISOString(),
        status: mock ? 'mock' : 'pending',
      };

      setWeightLog((prev) =>
        [newEntry, ...prev.filter((w) => w.date !== date)].sort((a, b) =>
          b.date.localeCompare(a.date)
        )
      );

      if (mock) {
        showToast(`Logged ${weight.toFixed(1)} lb`, 'success');
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(weightPayload);
        showToast('Offline — weight queued to sync', 'warning');
        return;
      }

      showToast(`Logging ${weight.toFixed(1)} lb...`, 'info');
      void postWeightLog(settings.apiUrl, weightPayload)
        .then((res) => {
          setWeightLog((prev) =>
            prev.map((w) => (w.date === date ? { ...w, status: 'synced', tab: res.tab } : w))
          );
          showToast(
            res.tab ? `Weight logged to ${res.tab}` : `Logged ${weight.toFixed(1)} lb`,
            'success'
          );
        })
        .catch(() => {
          enqueueMiscSync(weightPayload);
          showToast('Saved weight offline — will retry online', 'warning');
        });
    },
    [
      enqueueMiscSync,
      selectedNutritionDate,
      settings.apiUrl,
      settings.hapticsEnabled,
      settings.soundEnabled,
      showToast,
    ]
  );

  const clearPendingStepSyncRef = useRef<((date: string, steps: number) => void) | null>(null);

  const handleSaveSteps = useCallback(
    (
      steps: number,
      caloriesBurned: number,
      options?: {
        dateOverride?: string;
        source?: 'manual' | 'health_sync';
        silent?: boolean;
        skipCloudPost?: boolean;
      }
    ) => {
      const silent = Boolean(options?.silent);
      const source = options?.source ?? 'manual';
      const skipCloudPost = Boolean(options?.skipCloudPost);
      if (!silent) {
        triggerHaptic(15, settings.hapticsEnabled);
      }
      const date = options?.dateOverride || selectedNutritionDate || getTodayISO();
      const mock = settings.apiUrl.trim() === '';
      const safeSteps = Math.max(0, Math.round(steps));
      const computedBurn =
        caloriesBurned > 0
          ? caloriesBurned
          : calculateStepCalories(safeSteps, currentWeightLb);
      const stepsPayload = {
        type: 'steps' as const,
        date,
        steps: safeSteps,
        caloriesBurned: computedBurn,
        weightUsed: currentWeightLb,
        source,
      };

      setStepsByDate((prev) => ({
        ...prev,
        [date]: {
          date,
          steps: safeSteps,
          caloriesBurned: computedBurn,
          updatedAt: new Date().toISOString(),
          status: mock ? 'mock' : 'pending',
        },
      }));

      setWeeklyStats((prev) => {
        if (!prev || prev.todaySteps?.date !== date) return prev;
        return {
          ...prev,
          todaySteps: { date, steps: safeSteps, caloriesBurned: computedBurn },
        };
      });

      if (mock) {
        if (!silent) {
          showToast(`${safeSteps.toLocaleString()} steps (${computedBurn} kcal burned)`, 'success');
        }
        return;
      }

      if (skipCloudPost) return;

      clearPendingStepSyncRef.current?.(date, safeSteps);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(stepsPayload);
        if (!silent) {
          showToast(`Offline — ${safeSteps.toLocaleString()} steps queued to sync`, 'warning');
        }
        return;
      }

      void postStepsLog(settings.apiUrl, stepsPayload)
        .then(() => {
          setStepsByDate((prev) =>
            prev[date] ? { ...prev, [date]: { ...prev[date], status: 'synced' } } : prev
          );
          if (!silent) {
            showToast(
              `Synced ${safeSteps.toLocaleString()} steps (${computedBurn} kcal burned)`,
              'success'
            );
          }
        })
        .catch(() => {
          enqueueMiscSync(stepsPayload);
          if (!silent) {
            showToast(`Saved ${safeSteps.toLocaleString()} steps offline to retry`, 'warning');
          }
        });
    },
    [
      currentWeightLb,
      enqueueMiscSync,
      selectedNutritionDate,
      settings.apiUrl,
      settings.hapticsEnabled,
      showToast,
    ]
  );

  const handleWidgetQuickAction = useCallback((action: string) => {
    const clean = action.trim().toLowerCase();
    const nowToday = getTodayISO();
    setSelectedNutritionDate(nowToday);
    if (clean === 'barcode') {
      setActiveTab('nutrition');
      setEditingMealEntry(null);
      setAddMealMode('barcode');
      setShowAddMeal(true);
    } else if (clean === 'photo' || clean === 'meal' || clean === 'food') {
      setActiveTab('nutrition');
      setEditingMealEntry(null);
      setAddMealMode('photo');
      setShowAddMeal(true);
    } else if (clean === 'workout') {
      setActiveTab('queue');
    }
  }, []);

  const {
    healthStatus,
    nativeStepSource,
    handleSyncNativeSteps,
    handleConnectSamsungHealth,
    clearPendingStepSyncTimer,
  } = useNativeIntegration({
    settings,
    todayIso,
    setTodayIso,
    setSelectedNutritionDate,
    nutritionLog,
    todaySheetSummary,
    todayActivities,
    todayStepsEntry,
    stepsByDate,
    weeklyStats,
    latestWeight,
    currentWeightLb,
    handleSaveSteps,
    onWidgetQuickAction: handleWidgetQuickAction,
    showToast,
  });

  useEffect(() => {
    clearPendingStepSyncRef.current = clearPendingStepSyncTimer;
  }, [clearPendingStepSyncTimer]);

  const handleRefresh = useCallback(() => {
    triggerHaptic(12, settings.hapticsEnabled);
    if (isNativeAndroidApp()) {
      void handleSyncNativeSteps(false, false);
    }
    const runRefresh = async () => {
      if (!isMockMode && isOnline) {
        const promoted = promoteLocalLogsForCloudSync();
        if (
          promoted > 0 ||
          loadOfflineQueue().length > 0 ||
          loadOfflineNutrition().length > 0 ||
          loadOfflineMisc().length > 0
        ) {
          await retryOfflineQueue(true);
        }
      }
      await syncQueue(settings.apiUrl, true);
    };
    void runRefresh();
  }, [
    handleSyncNativeSteps,
    isMockMode,
    isOnline,
    promoteLocalLogsForCloudSync,
    retryOfflineQueue,
    settings.apiUrl,
    settings.hapticsEnabled,
    syncQueue,
  ]);

  const handleStartIntermediateSetRest = useCallback(
    (
      exerciseName: string,
      setNumber: number,
      totalSets: number,
      options?: { skipRestTimer?: boolean; supersetNextExercise?: string }
    ) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);
      if (!workoutSessionTrackerRef.current) {
        workoutSessionTrackerRef.current = {
          startedAtMs: Date.now(),
          exercisesCount: 0,
          totalSets: 0,
          totalVolumeLb: 0,
          prsHit: [],
        };
      }
      if (options?.skipRestTimer && options.supersetNextExercise) {
        showToast(
          `Superset! Move straight to ${options.supersetNextExercise} (rest after pair)`,
          'info'
        );
        return;
      }
      const exRest =
        exercisePrefs[normalizeExerciseKey(exerciseName)]?.restSeconds ??
        settings.defaultRestSeconds;
      startRestTimer(exRest, exerciseName, false);
      showToast(
        setNumber > 0
          ? `${exerciseName} — Set ${setNumber}/${totalSets} done · Rest started`
          : `${exerciseName} — Warmup done · Rest started`,
        'success'
      );
    },
    [
      exercisePrefs,
      settings.defaultRestSeconds,
      settings.hapticsEnabled,
      settings.soundEnabled,
      showToast,
      startRestTimer,
    ]
  );

  const handleLogActivityBurn = useCallback(
    (rawPayload: ActivityBurnPayload) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);
      const localId = makeLocalId();
      const payload: ActivityBurnPayload = { ...rawPayload, entryId: localId };
      const mock = settings.apiUrl.trim() === '';

      setActivityBurnLog((prev) => [
        {
          localId,
          loggedAt: new Date().toISOString(),
          payload,
          status: mock ? 'mock' : 'pending',
        },
        ...prev,
      ]);

      if (mock) {
        showToast(`Logged ${payload.caloriesBurned} kcal workout burn`, 'success');
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        enqueueMiscSync(payload, localId);
        showToast('Offline — workout burn queued to sync', 'warning');
        return;
      }

      void postActivityBurn(settings.apiUrl, payload)
        .then((res) => {
          setActivityBurnLog((prev) =>
            prev.map((a) =>
              a.localId === localId ? { ...a, status: 'synced', row: res.row } : a
            )
          );
          showToast(`Synced ${payload.caloriesBurned} kcal workout burn`, 'success');
        })
        .catch(() => {
          enqueueMiscSync(payload, localId);
          showToast('Saved workout burn offline — will retry online', 'warning');
        });
    },
    [
      enqueueMiscSync,
      settings.apiUrl,
      settings.hapticsEnabled,
      settings.soundEnabled,
      showToast,
    ]
  );

  const handleDeleteActivityBurn = useCallback(
    (localId: string) => {
      triggerHaptic(10, settings.hapticsEnabled);
      const target =
        activityBurnLog.find((a) => a.localId === localId) ??
        selectedDayActivities.find((a) => a.localId === localId);
      const wasQueuedOffline = offlineMisc.some((m) => m.localId === localId);

      setActivityBurnLog((prev) => prev.filter((a) => a.localId !== localId));
      setOfflineMisc((prev) => prev.filter((m) => m.localId !== localId));

      if (target) {
        const valSig = makeActivitySignature(
          target.payload.date,
          target.payload.activity,
          target.payload.durationMinutes,
          target.payload.caloriesBurned
        );
        const idSig = target.payload.entryId ? `id:${target.payload.entryId}` : null;
        setDeletedActivityKeys((prev) => {
          const next = [...prev, valSig];
          if (idSig) next.push(idSig);
          return Array.from(new Set(next));
        });

        const trimmed = settings.apiUrl.trim();
        if (trimmed && !wasQueuedOffline) {
          const delPayload: ActivityDeletePayload = {
            type: 'delete_activity',
            entryId: target.payload.entryId ?? localId,
            row: target.row,
            date: target.payload.date,
            activity: target.payload.activity,
            durationMinutes: target.payload.durationMinutes,
            caloriesBurned: target.payload.caloriesBurned,
          };
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            enqueueMiscSync(delPayload);
          } else {
            void postActivityDelete(trimmed, delPayload).catch((err) => {
              if (!isLegacyUnsupportedEndpointError(err)) {
                enqueueMiscSync(delPayload);
              }
            });
          }
        }
      }

      showToast('Removed workout burn', 'info');
    },
    [
      activityBurnLog,
      enqueueMiscSync,
      offlineMisc,
      selectedDayActivities,
      settings.apiUrl,
      settings.hapticsEnabled,
      showToast,
    ]
  );

  const handleCopyRecap = useCallback(
    (text: string) => {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard
          .writeText(text)
          .then(() => showToast('Weekly recap copied to clipboard!', 'success'))
          .catch(() => showToast('Could not copy automatically', 'warning'));
      } else {
        showToast('Clipboard unavailable in this browser', 'warning');
      }
    },
    [showToast]
  );

  const handleApplyAdaptiveCalorieTarget = useCallback(
    (nextCalories: number) => {
      const safeCal = Math.max(1100, Math.round(nextCalories));
      const updated: AppSettings = { ...settings, calorieTarget: safeCal };
      setSettings(updated);
      saveSettings(updated);
      if (updated.apiUrl.trim()) {
        pushLibraryToCloud(savedMeals, customBarcodes, {
          calorieTarget: safeCal,
          proteinTarget: updated.proteinTarget,
        });
      }
      triggerHaptic(14, settings.hapticsEnabled);
      showToast(`Daily calorie target updated to ${safeCal.toLocaleString()} kcal`, 'success');
    },
    [customBarcodes, pushLibraryToCloud, savedMeals, settings, showToast]
  );

  const handleApplyProteinTarget = useCallback(
    (nextProtein: number) => {
      const safeProtein = Math.max(40, Math.round(nextProtein));
      const updated: AppSettings = { ...settings, proteinTarget: safeProtein };
      setSettings(updated);
      saveSettings(updated);
      if (updated.apiUrl.trim()) {
        pushLibraryToCloud(savedMeals, customBarcodes, {
          calorieTarget: updated.calorieTarget,
          proteinTarget: safeProtein,
        });
      }
      triggerHaptic(14, settings.hapticsEnabled);
      showToast(`Daily protein target updated to ${safeProtein}g`, 'success');
    },
    [customBarcodes, pushLibraryToCloud, savedMeals, settings, showToast]
  );

  const openPlateCalculator = useCallback(
    (weight: number, unit: WeightUnit, onApply: (wt: number, u: WeightUnit) => void) => {
      setPlateCalcState({ open: true, weight, unit, onApply });
    },
    []
  );

  const isSundayMorning = useMemo(() => {
    const now = new Date();
    return now.getDay() === 0 && now.getHours() < 13;
  }, []);

  const todayMealCount = useMemo(
    () => nutritionLog.filter((e) => e.payload.date === todayIso).length,
    [nutritionLog, todayIso]
  );

  const nutritionPendingCount = offlineNutrition.length + offlineMisc.length;
  const totalPendingCount = offlineQueue.length + nutritionPendingCount;

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-zinc-950 text-zinc-50">
      <HeaderBar
        isMockMode={isMockMode}
        isOnline={isOnline}
        isSyncing={isSyncing}
        pendingCount={totalPendingCount}
        streak={computeStreak(sessionLog, new Date(), {
          nutritionLog,
          dailyNutritionStats: weeklyStats?.dailyNutrition,
          carryover:
            settings.streakCarryoverDays && settings.streakCarryoverDays > 0
              ? {
                  endDate:
                    settings.streakCarryoverEndDate ?? shiftIsoDate(todayIso, -1),
                  days: settings.streakCarryoverDays,
                }
              : undefined,
        })}
        onRefresh={handleRefresh}
        onRetryOffline={() => void retryOfflineQueue(false)}
        onOpenSettings={() => setShowSettings(true)}
      />

      <Toast toast={toast} />

      {/* Main Scroll Area */}
      <main className="app-scroll relative flex-1">
        <div className="mx-auto max-w-lg px-3 pb-24 pt-3.5">
          <Suspense
            fallback={
              <div className="flex items-center justify-center py-16 text-xs font-semibold text-zinc-500">
                Loading…
              </div>
            }
          >
          {activeTab === 'queue' ? (
            <div className="space-y-3.5">
              {isSundayMorning && !dismissedSundayBanner && (
                <SundayRecapBanner
                  onOpenRecap={() => {
                    setDismissedSundayBanner(true);
                    setActiveTab('stats');
                  }}
                  onDismiss={() => setDismissedSundayBanner(true)}
                />
              )}

              {/* Workout Queue Toolbar (Add to Queue / Templates) */}
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-zinc-800/90 bg-zinc-900/90 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-zinc-300">
                    Active Queue ({queue.length})
                  </p>
                  <p className="truncate text-[11px] text-zinc-500">
                    Progress auto-saves if you switch tabs mid-workout
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(10, settings.hapticsEnabled);
                      setEditingLiftEntry(null);
                      setAddExerciseMode('queue');
                      setShowAddSheet(true);
                    }}
                    className="flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-500 px-2.5 text-xs font-extrabold text-zinc-950 transition hover:bg-emerald-400 active:scale-95"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.8} />
                    <span>Add</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(10, settings.hapticsEnabled);
                      setShowTemplatesSheet(true);
                    }}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 text-xs font-extrabold text-emerald-300 transition active:scale-95"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>Templates</span>
                  </button>
                </div>
              </div>

              {offlineQueue.length > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-amber-300">
                      {offlineQueue.length} unsent set{offlineQueue.length === 1 ? '' : 's'}
                    </p>
                    <p className="text-xs text-amber-200/80">
                      Saved locally — retries automatically online.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void retryOfflineQueue(false)}
                    disabled={isRetryingOffline}
                    className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-extrabold text-zinc-950 transition active:scale-95 disabled:opacity-60"
                  >
                    <CloudUpload className="h-4 w-4" />
                    <span>{isRetryingOffline ? 'Syncing...' : 'Retry Sync'}</span>
                  </button>
                </div>
              )}

              {/* Queue Cards or Empty / Loading State */}
              {!hasLoadedOnce && isSyncing ? (
                <div className="space-y-3.5">
                  {[0, 1].map((n) => (
                    <div
                      key={n}
                      className="h-64 animate-pulse rounded-2xl border border-zinc-800/80 bg-zinc-900/70"
                    />
                  ))}
                </div>
              ) : queue.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-3xl border border-zinc-800/90 bg-zinc-900/70 px-6 py-12 text-center">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                    <CheckCircle2 className="h-9 w-9" />
                  </div>
                  <h2 className="text-xl font-extrabold tracking-tight text-white">
                    All sets logged!
                  </h2>
                  <p className="mt-1.5 max-w-xs text-sm text-zinc-400">
                    Add exercises to your queue to log set-by-set, load a routine, or instant-log
                    completed sets straight to your Sheet.
                  </p>

                  <div className="mt-6 flex w-full max-w-xs flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingLiftEntry(null);
                        setAddExerciseMode('queue');
                        setShowAddSheet(true);
                      }}
                      className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98]"
                    >
                      <ListPlus className="h-5 w-5" strokeWidth={2.5} />
                      <span>Add Exercise to Queue</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowTemplatesSheet(true)}
                      className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-extrabold text-emerald-300 transition hover:bg-emerald-500/20 active:scale-[0.98]"
                    >
                      <Layers className="h-5 w-5" strokeWidth={2.5} />
                      <span>Load Template / Last Session</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingLiftEntry(null);
                        setAddExerciseMode('instant');
                        setShowAddSheet(true);
                      }}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/90 px-4 text-xs font-extrabold text-zinc-100 transition hover:bg-zinc-800 active:scale-[0.98]"
                    >
                      <Zap className="h-4 w-4 text-emerald-400" />
                      <span>Instant Log to Sheet</span>
                    </button>

                    {!isMockMode && (
                      <button
                        type="button"
                        onClick={handleRefresh}
                        disabled={isSyncing}
                        className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-4 text-xs font-bold text-zinc-300 transition hover:bg-zinc-900 active:scale-[0.98] disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-4 w-4 text-emerald-400 ${isSyncing ? 'animate-spin' : ''}`}
                        />
                        <span>Sync Queue from Sheet</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <SortableGroup
                  order={queue.map((q) => q.id)}
                  onReorder={handleReorderQueue}
                  className="gap-3.5"
                  hapticsEnabled={settings.hapticsEnabled}
                >
                {queue.map((item, idx) => {
                  const exKey = normalizeExerciseKey(item.exercise);
                  const prevItem = idx > 0 ? queue[idx - 1] : null;
                  const nextItem = idx < queue.length - 1 ? queue[idx + 1] : null;
                  const isSupersetFirst = Boolean(
                    item.supersetGroup && nextItem?.supersetGroup === item.supersetGroup
                  );
                  const isSupersetSecond = Boolean(
                    item.supersetGroup && prevItem?.supersetGroup === item.supersetGroup
                  );
                  let supersetLetterIdx = 0;
                  if (isSupersetFirst || isSupersetSecond) {
                    const seenGroups = new Set<string>();
                    for (let i = 0; i <= idx; i++) {
                      const g = queue[i].supersetGroup;
                      if (g) seenGroups.add(g);
                    }
                    supersetLetterIdx = Math.max(0, seenGroups.size - 1);
                  }
                  const letter = String.fromCharCode(65 + (supersetLetterIdx % 26));
                  const supersetBadge = isSupersetFirst
                    ? `Superset ${letter}1`
                    : isSupersetSecond
                      ? `Superset ${letter}2`
                      : undefined;
                  return (
                    <SortableItem key={item.id} id={item.id}>
                    <QueueCard
                      item={item}
                      index={idx}
                      totalCount={queue.length}
                      supersetBadge={supersetBadge}
                      isSupersetFirst={isSupersetFirst}
                      supersetPartnerName={isSupersetFirst ? nextItem?.exercise : undefined}
                      recentHistory={getExerciseHistorySessions(sessionLog, item.exercise, 5)}
                      draft={queueDrafts[item.id]}
                      prRecord={prRecordsByExercise.get(exKey)}
                      preferredUnit={exercisePrefs[exKey]?.unit ?? 'lb'}
                      preferredRestSeconds={exercisePrefs[exKey]?.restSeconds}
                      hapticsEnabled={settings.hapticsEnabled}
                      onDraftChange={handleQueueDraftChange}
                      onChangeUnitPref={handleSaveExerciseUnitPref}
                      onOpenPlateCalc={openPlateCalculator}
                      onStartSetRest={handleStartIntermediateSetRest}
                      onMoveItem={handleMoveQueueItem}
                      onToggleSupersetWithNext={handleToggleSupersetWithNext}
                      onRemoveItem={handleRemoveQueueItem}
                      onLogSets={(payloads, queueId) => handleLogSets(payloads, queueId)}
                    />
                    </SortableItem>
                  );
                })}
                </SortableGroup>
              )}
            </div>
          ) : activeTab === 'nutrition' ? (
            <div className="space-y-3.5">
              {isSundayMorning && !dismissedSundayBanner && (
                <SundayRecapBanner
                  onOpenRecap={() => {
                    setDismissedSundayBanner(true);
                    setActiveTab('stats');
                  }}
                  onDismiss={() => setDismissedSundayBanner(true)}
                />
              )}

              <NutritionView
                entries={nutritionLog}
                sessionEntries={sessionLog}
                weightLog={weightLog}
                dailyNutritionStats={weeklyStats?.dailyNutrition}
                savedMeals={savedMeals}
                selectedDate={selectedNutritionDate}
                sheetDaySummary={selectedDaySheetSummary}
                calorieTarget={settings.calorieTarget}
                proteinTarget={settings.proteinTarget}
                defaultBodyWeightLb={settings.defaultBodyWeightLb}
                pendingCount={nutritionPendingCount}
                isRetrying={isRetryingOffline}
                latestWeight={latestWeight}
                todayWeightLogged={todayWeightLogged}
                todaySteps={selectedDayStepsEntry.steps}
                stepCaloriesBurned={selectedDayStepsEntry.caloriesBurned}
                todayActivities={selectedDayActivities}
                hapticsEnabled={settings.hapticsEnabled}
                onSelectDate={setSelectedNutritionDate}
                onOpenAddMeal={(m) => {
                  triggerHaptic(10, settings.hapticsEnabled);
                  setEditingMealEntry(null);
                  setAddMealMode(m);
                  setShowAddMeal(true);
                }}
                onEditEntry={(entry) => {
                  triggerHaptic(10, settings.hapticsEnabled);
                  setEditingMealEntry(entry);
                  setAddMealMode('manual');
                  setShowAddMeal(true);
                }}
                onRepeatMealToday={handleRepeatMealToday}
                onOpenAddExercise={() => {
                  triggerHaptic(10, settings.hapticsEnabled);
                  setEditingLiftEntry(null);
                  setAddExerciseMode('instant');
                  setShowAddSheet(true);
                }}
                onEditLift={(entry) => {
                  triggerHaptic(10, settings.hapticsEnabled);
                  setEditingLiftEntry(entry);
                  setShowAddSheet(true);
                }}
                onDeleteLift={handleDeleteLift}
                onOpenMovement={(sec) => {
                  triggerHaptic(10, settings.hapticsEnabled);
                  setMovementSection(sec);
                  setShowMovementSheet(true);
                }}
                onLogWeight={handleLogWeight}
                onRetryOffline={() => void retryOfflineQueue(false)}
                onDeleteEntry={handleDeleteNutritionEntry}
                onQuickLogSavedMeal={handleQuickLogSavedMeal}
                onSaveMeal={handleSaveMeal}
                onDeleteSavedMeal={handleDeleteSavedMeal}
                waterByDate={waterByDate}
                waterTargetOz={settings.waterTargetOz ?? DEFAULT_WATER_TARGET_OZ}
                fiberTargetG={settings.fiberTargetG ?? DEFAULT_FIBER_TARGET_G}
                sodiumLimitMg={settings.sodiumLimitMg ?? DEFAULT_SODIUM_LIMIT_MG}
                onSetWater={handleSetWater}
                onCopyDayMeals={handleCopyDayMeals}
                onCopyMealToDate={handleCopyMealToDate}
                showMedicationTracking={Boolean(
                  settings.showMedicationTracking || medicationLog.length > 0
                )}
                medicationLog={medicationLog}
                medicationName={settings.medicationName}
                medicationCadenceDays={settings.medicationCadenceDays}
                onLogMedication={handleLogMedication}
                onOpenMedicationTracker={() => {
                  triggerHaptic(8, settings.hapticsEnabled);
                  if (!settings.showMedicationTracking) {
                    setSettings((prev) => {
                      const updated = { ...prev, showMedicationTracking: true };
                      saveSettings(updated);
                      return updated;
                    });
                  }
                  setActiveTab('stats');
                }}
              />
            </div>
          ) : activeTab === 'stats' ? (
            <StatsView
              stats={weeklyStats}
              nutritionLog={nutritionLog}
              locallyAuthoritativeDates={locallyAuthoritativeDates}
              sessionLog={sessionLog}
              weightLog={weightLog}
              calorieTarget={settings.calorieTarget}
              proteinTarget={settings.proteinTarget}
              showMedicationTracking={Boolean(settings.showMedicationTracking)}
              isMockMode={isMockMode}
              isSyncing={isSyncing}
              onRefresh={handleRefresh}
              onCopyRecap={handleCopyRecap}
              onApplyCalorieTarget={handleApplyAdaptiveCalorieTarget}
              onApplyProteinTarget={handleApplyProteinTarget}
              medicationLog={medicationLog}
              medicationName={settings.medicationName}
              medicationCadenceDays={settings.medicationCadenceDays}
              fitnessGoal={settings.fitnessGoal}
              todayIso={todayIso}
              hapticsEnabled={settings.hapticsEnabled}
              onLogMedication={handleLogMedication}
              onDeleteMedication={handleDeleteMedication}
              onSelectDate={(iso) => {
                triggerHaptic(8, settings.hapticsEnabled);
                setSelectedNutritionDate(iso);
                setActiveTab('nutrition');
              }}
            />
          ) : (
            <SessionLogView
              entries={sessionLog}
              nutritionEntries={nutritionLog}
              weightLog={weightLog}
              stepsByDate={stepsByDate}
              activityBurnLog={activityBurnLog}
              pendingCount={totalPendingCount}
              isRetrying={isRetryingOffline}
              hapticsEnabled={settings.hapticsEnabled}
              onRetryOffline={() => void retryOfflineQueue(false)}
              onClearSession={handleClearSession}
              onOpenDay={(iso) => {
                triggerHaptic(8, settings.hapticsEnabled);
                setSelectedNutritionDate(iso);
                setActiveTab('nutrition');
              }}
              onEditLift={(entry) => {
                triggerHaptic(10, settings.hapticsEnabled);
                setEditingLiftEntry(entry);
                setShowAddSheet(true);
              }}
              onDeleteLift={handleDeleteLift}
            />
          )}
          </Suspense>
        </div>
      </main>

      {/* Floating "+ Add Exercise" Button */}
      {activeTab === 'queue' && (
        <div className="pointer-events-none relative mx-auto w-full max-w-lg">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(12, settings.hapticsEnabled);
              setEditingLiftEntry(null);
              setAddExerciseMode('queue');
              setShowAddSheet(true);
            }}
            aria-label="Add Exercise"
            className="pointer-events-auto absolute bottom-3.5 right-3.5 z-20 flex min-h-[52px] items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500 px-4 text-sm font-extrabold text-zinc-950 shadow-xl shadow-emerald-950/60 transition hover:bg-emerald-400 active:scale-95"
          >
            <Plus className="h-5 w-5" strokeWidth={3} />
            <span>Add Exercise</span>
          </button>
        </div>
      )}

      {/* Sticky Rest Timer Banner */}
      <RestTimerBanner
        timer={restTimer}
        soundEnabled={settings.soundEnabled}
        hapticsEnabled={settings.hapticsEnabled}
        onSelectPreset={startRestTimer}
        onTogglePause={handleTogglePauseTimer}
        onAdjustSeconds={handleAdjustTimerSeconds}
        onSkip={handleSkipTimer}
        onComplete={handleCompleteTimer}
      />

      {/* Bottom Tab Navigation */}
      <BottomNav
        activeTab={activeTab}
        queueCount={queue.length}
        todayMealCount={todayMealCount}
        pendingNutritionCount={nutritionPendingCount}
        sessionCount={sessionLog.length}
        pendingCount={offlineQueue.length}
        isSundayMorning={isSundayMorning}
        onSelectTab={(tab) => {
          triggerHaptic(8, settings.hapticsEnabled);
          setActiveTab(tab);
        }}
      />

      {/* Modals / Sheets */}
      <Suspense fallback={null}>
      <AddExerciseSheet
        open={showAddSheet}
        initialMode={addExerciseMode}
        exercises={exercises}
        sessionLog={sessionLog}
        prRecordsByExercise={prRecordsByExercise}
        exercisePrefs={exercisePrefs}
        targetDate={activeTab === 'nutrition' ? selectedNutritionDate : todayIso}
        editingEntry={editingLiftEntry}
        hapticsEnabled={settings.hapticsEnabled}
        onClose={() => {
          setShowAddSheet(false);
          setEditingLiftEntry(null);
        }}
        onChangeUnitPref={handleSaveExerciseUnitPref}
        onOpenPlateCalc={openPlateCalculator}
        onQueueExercise={handleAddExerciseToQueue}
        onLogExercise={(payload) => handleLogSets([payload])}
        onUpdateExercise={handleUpdateLift}
      />
      </Suspense>

      <WorkoutTemplatesSheet
        open={showTemplatesSheet}
        currentQueue={queue}
        sessionLog={sessionLog}
        customTemplates={workoutTemplates}
        hapticsEnabled={settings.hapticsEnabled}
        onClose={() => setShowTemplatesSheet(false)}
        onLoadQueueItems={handleLoadQueueItems}
        onSaveTemplate={handleSaveWorkoutTemplate}
        onDeleteTemplate={handleDeleteWorkoutTemplate}
        onClearQueue={handleClearQueue}
      />

      <PlateCalculatorModal
        open={plateCalcState.open}
        targetWeight={plateCalcState.weight}
        unit={plateCalcState.unit}
        hapticsEnabled={settings.hapticsEnabled}
        onClose={() => setPlateCalcState((prev) => ({ ...prev, open: false }))}
        onApplyWeight={plateCalcState.onApply}
      />

      <Suspense fallback={null}>
      <AddMealSheet
        open={showAddMeal}
        initialMode={addMealMode}
        targetDate={selectedNutritionDate}
        editingEntry={editingMealEntry}
        savedMeals={savedMeals}
        nutritionHistory={nutritionLog}
        geminiApiKey={settings.geminiApiKey}
        soundEnabled={settings.soundEnabled}
        hapticsEnabled={settings.hapticsEnabled}
        initialSharedText={sharedMealText}
        onClose={() => {
          setShowAddMeal(false);
          setEditingMealEntry(null);
          setSharedMealText('');
        }}
        onOpenSettings={() => setShowSettings(true)}
        onLogMeal={handleLogMeal}
        onUpdateMeal={handleUpdateMeal}
        onSaveMeal={handleSaveMeal}
        onSaveCustomBarcode={handleSaveCustomBarcode}
        onQuickLogSavedMeal={handleQuickLogSavedMeal}
        onDeleteSavedMeal={handleDeleteSavedMeal}
      />
      </Suspense>

      <MovementSheet
        open={showMovementSheet}
        initialSection={movementSection}
        targetDate={selectedNutritionDate}
        currentWeightLb={currentWeightLb}
        todaySteps={selectedDayStepsEntry.steps}
        todayActivities={selectedDayActivities}
        hapticsEnabled={settings.hapticsEnabled}
        healthStatus={healthStatus}
        stepSource={nativeStepSource}
        onClose={() => setShowMovementSheet(false)}
        onSaveSteps={handleSaveSteps}
        onSyncNativeSteps={(targetDate) => void handleSyncNativeSteps(true, true, targetDate)}
        onConnectSamsungHealth={() => void handleConnectSamsungHealth()}
        onOpenHealthConnectSettings={() => void openNativeHealthConnectSettings()}
        onOpenSamsungHealth={() => void openNativeSamsungHealth()}
        onLogActivityBurn={handleLogActivityBurn}
        onDeleteActivityBurn={handleDeleteActivityBurn}
      />

      <SettingsModal
        open={showSettings}
        settings={settings}
        pendingCount={totalPendingCount}
        lastSyncAt={lastSyncAt}
        savedMealsCount={savedMeals.length}
        customBarcodesCount={Object.keys(customBarcodes).length}
        sheetSchemaVersion={sheetSchemaVersion}
        isSyncing={isSyncing}
        onClose={() => setShowSettings(false)}
        onSave={(next) => handleSaveSettings(next)}
        onTestSheetUrl={handleTestSheetUrl}
        onExportBackup={() => void handleExportBackup()}
        onImportBackup={handleImportBackup}
      />

      <WorkoutCompleteModal
        open={Boolean(workoutCompleteSummary)}
        summary={workoutCompleteSummary}
        currentWeightLb={currentWeightLb}
        onClose={() => setWorkoutCompleteSummary(null)}
        onLogWorkoutBurn={(durationMinutes, caloriesBurned) => {
          handleLogActivityBurn({
            type: 'activity',
            date: getTodayISO(),
            activity: 'Weightlifting',
            durationMinutes,
            intensity: 'Moderate',
            caloriesBurned,
            weightUsed: currentWeightLb,
            source: 'manual',
            notes: workoutCompleteSummary
              ? `${workoutCompleteSummary.totalSets} sets · ${workoutCompleteSummary.totalVolumeLb.toLocaleString()} lb`
              : 'Completed LiftLog queue',
          });
        }}
      />

      <OnboardingModal
        open={showOnboarding}
        initialWeightLb={currentWeightLb}
        initialGoal={settings.fitnessGoal}
        onComplete={(res) => {
          const updated: AppSettings = {
            ...settings,
            defaultBodyWeightLb: res.bodyWeightLb,
            fitnessGoal: res.goal,
            calorieTarget: res.calorieTarget,
            proteinTarget: res.proteinTarget,
            onboardingCompleted: true,
          };
          setSettings(updated);
          saveSettings(updated);
          setShowOnboarding(false);
          if (res.openSettingsAfter) {
            setShowSettings(true);
          } else {
            showToast(
              `Targets set: ${res.calorieTarget.toLocaleString()} kcal · ${res.proteinTarget}g protein`,
              'success'
            );
          }
        }}
        onSkip={() => {
          const updated: AppSettings = { ...settings, onboardingCompleted: true };
          setSettings(updated);
          saveSettings(updated);
          setShowOnboarding(false);
        }}
      />
    </div>
  );
}

export default App;
