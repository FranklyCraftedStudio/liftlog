import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CloudUpload, Plus, RefreshCw, Sun } from 'lucide-react';
import { AddExerciseSheet } from './components/AddExerciseSheet';
import { AddMealSheet, type AddMealInitialMode } from './components/AddMealSheet';
import { BottomNav } from './components/BottomNav';
import { HeaderBar } from './components/HeaderBar';
import { MovementSheet } from './components/MovementSheet';
import { NutritionView } from './components/NutritionView';
import { QueueCard } from './components/QueueCard';
import { RestTimerBanner, type RestTimerState } from './components/RestTimerBanner';
import { SessionLogView } from './components/SessionLogView';
import { SettingsModal } from './components/SettingsModal';
import { StatsView } from './components/StatsView';
import { Toast } from './components/Toast';
import {
  DEFAULT_CALORIE_TARGET,
  DEFAULT_PROTEIN_TARGET,
  calculateStepCalories,
  getTodayISO,
} from './config';
import {
  buildBestWeightByExercise,
  formatWeightDelta,
  normalizeExerciseKey,
} from './utils/pr';
import { computeStreak } from './utils/streak';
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
  LiftLogBackupData,
  LogSetPayload,
  MealCategory,
  MiscSyncPayload,
  NutritionDeletePayload,
  NutritionLogEntry,
  NutritionLogPayload,
  NutritionSource,
  NutritionUpdatePayload,
  OfflineMiscEntry,
  OfflineNutritionEntry,
  OfflineQueueEntry,
  QueueItem,
  SavedMeal,
  SessionLogEntry,
  SetDeletePayload,
  SetUpdatePayload,
  StepsLogEntry,
  ToastMessage,
  WeeklyStatsData,
  WeightLogEntry,
} from './types';
import { playLogConfirmCue, triggerHaptic, unlockAudio } from './utils/feedback';
import {
  cancelNativeRestNotification,
  connectNativeSamsungHealth,
  getNativeHealthStatus,
  isNativeAndroidApp,
  openNativeHealthConnectSettings,
  openNativeSamsungHealth,
  readNativePhoneSteps,
  readNativeStepsHistory,
  scheduleNativeRestNotification,
  subscribeNativeStepUpdates,
  syncAndroidHomeWidget,
  type HealthStatusResult,
} from './utils/nativeBridge';
import {
  clearCachedStats,
  loadActivityBurnLog,
  loadCachedExercises,
  loadCachedQueue,
  loadCachedStats,
  loadCustomBarcodes,
  loadDeletedActivityKeys,
  loadDeletedLiftKeys,
  loadLastSyncAt,
  loadLibrarySynced,
  loadNutritionLog,
  loadOfflineMisc,
  loadOfflineNutrition,
  loadOfflineQueue,
  loadSavedMeals,
  loadSessionLog,
  loadSettings,
  loadStepsLog,
  loadWeightLog,
  saveActivityBurnLog,
  saveAllCustomBarcodes,
  saveCachedExercises,
  saveCachedQueue,
  saveCachedStats,
  saveCustomBarcodeProduct,
  saveDeletedActivityKeys,
  saveDeletedLiftKeys,
  saveLastSyncAt,
  saveLibrarySynced,
  saveNutritionLog,
  saveOfflineMisc,
  saveOfflineNutrition,
  saveOfflineQueue,
  saveSavedMeals,
  saveSessionLog,
  saveSettings,
  saveStepsLog,
  saveWeightLog,
} from './utils/storage';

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

function makeLiftSignature(
  date: string,
  exercise: string,
  sets: number,
  reps: number,
  weight: number
): string {
  return `lift:${date}:${exercise.trim().toLowerCase()}:${sets}:${reps}:${weight}`;
}

function isLegacyUnsupportedEndpointError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Missing required field: exercise/i.test(msg);
}

const INITIAL_TIMER: RestTimerState = {
  active: false,
  totalSeconds: 90,
  endTime: null,
  remainingMs: 0,
  paused: false,
  completed: false,
};

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [queue, setQueue] = useState<QueueItem[]>(() =>
    loadSettings().apiUrl.trim() ? (loadCachedQueue() ?? []) : []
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
  const [showAddMeal, setShowAddMeal] = useState<boolean>(false);
  const [addMealMode, setAddMealMode] = useState<AddMealInitialMode>('photo');
  const [showMovementSheet, setShowMovementSheet] = useState<boolean>(false);
  const [movementSection, setMovementSection] = useState<'steps' | 'workout'>('steps');
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [healthStatus, setHealthStatus] = useState<HealthStatusResult | null>(null);
  const [nativeStepSource, setNativeStepSource] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [restTimer, setRestTimer] = useState<RestTimerState>(INITIAL_TIMER);

  const toastTimerRef = useRef<number | null>(null);
  const retryingRef = useRef<boolean>(false);
  const todayIsoRef = useRef<string>(todayIso);
  const stepsByDateRef = useRef<Record<string, StepsLogEntry>>(stepsByDate);
  const weeklyStatsRef = useRef<WeeklyStatsData | null>(weeklyStats);
  const currentWeightLbRef = useRef<number>(202.5);
  const lastCloudSyncedStepsRef = useRef<{ date: string; steps: number }>({
    date: '',
    steps: 0,
  });
  const stepCloudSyncTimerRef = useRef<number | null>(null);
  const syncNativeStepsRef = useRef<((announce?: boolean, promptPermission?: boolean) => Promise<void>) | null>(null);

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
  useEffect(() => {
    saveCachedQueue(queue);
  }, [queue]);

  useEffect(() => {
    saveCachedExercises(exercises);
  }, [exercises]);

  useEffect(() => {
    saveSessionLog(sessionLog);
  }, [sessionLog]);

  useEffect(() => {
    saveOfflineQueue(offlineQueue);
  }, [offlineQueue]);

  useEffect(() => {
    saveNutritionLog(nutritionLog);
  }, [nutritionLog]);

  useEffect(() => {
    saveOfflineNutrition(offlineNutrition);
  }, [offlineNutrition]);

  useEffect(() => {
    saveSavedMeals(savedMeals);
  }, [savedMeals]);

  useEffect(() => {
    saveAllCustomBarcodes(customBarcodes);
  }, [customBarcodes]);

  useEffect(() => {
    saveOfflineMisc(offlineMisc);
  }, [offlineMisc]);

  useEffect(() => {
    saveDeletedActivityKeys(deletedActivityKeys);
  }, [deletedActivityKeys]);

  useEffect(() => {
    saveDeletedLiftKeys(deletedLiftKeys);
  }, [deletedLiftKeys]);

  // Schedule/cancel native Android background rest timer notification
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    if (restTimer.active && !restTimer.paused && !restTimer.completed && restTimer.endTime) {
      void scheduleNativeRestNotification(
        restTimer.endTime,
        settings.soundEnabled,
        settings.hapticsEnabled
      );
    } else {
      void cancelNativeRestNotification();
    }
  }, [
    restTimer.active,
    restTimer.paused,
    restTimer.completed,
    restTimer.endTime,
    settings.soundEnabled,
    settings.hapticsEnabled,
  ]);

  useEffect(() => {
    if (weeklyStats) {
      saveCachedStats(weeklyStats);
    }
  }, [weeklyStats]);

  useEffect(() => {
    saveWeightLog(weightLog);
  }, [weightLog]);

  useEffect(() => {
    saveStepsLog(stepsByDate);
  }, [stepsByDate]);

  useEffect(() => {
    saveActivityBurnLog(activityBurnLog);
  }, [activityBurnLog]);

  // Start or reset rest timer
  const startRestTimer = useCallback((seconds: number) => {
    const ms = seconds * 1000;
    setRestTimer({
      active: true,
      totalSeconds: seconds,
      endTime: Date.now() + ms,
      remainingMs: ms,
      paused: false,
      completed: false,
    });
  }, []);

  const handleTogglePauseTimer = useCallback(() => {
    setRestTimer((prev) => {
      if (!prev.active || prev.completed) return prev;
      if (prev.paused) {
        return {
          ...prev,
          paused: false,
          endTime: Date.now() + prev.remainingMs,
        };
      }
      const left = Math.max(0, (prev.endTime ?? Date.now()) - Date.now());
      return {
        ...prev,
        paused: true,
        endTime: null,
        remainingMs: left,
      };
    });
  }, []);

  const handleAdd30sTimer = useCallback(() => {
    setRestTimer((prev) => {
      if (!prev.active) return prev;
      if (prev.completed) {
        return {
          active: true,
          totalSeconds: 30,
          endTime: Date.now() + 30_000,
          remainingMs: 30_000,
          paused: false,
          completed: false,
        };
      }
      if (prev.paused) {
        const nextMs = prev.remainingMs + 30_000;
        return {
          ...prev,
          totalSeconds: Math.max(prev.totalSeconds, Math.ceil(nextMs / 1000)),
          remainingMs: nextMs,
        };
      }
      const left = Math.max(0, (prev.endTime ?? Date.now()) - Date.now());
      const nextMs = left + 30_000;
      return {
        ...prev,
        totalSeconds: Math.max(prev.totalSeconds, Math.ceil(nextMs / 1000)),
        endTime: Date.now() + nextMs,
        remainingMs: nextMs,
      };
    });
  }, []);

  const handleSkipTimer = useCallback(() => {
    setRestTimer(INITIAL_TIMER);
  }, []);

  const handleCompleteTimer = useCallback(() => {
    setRestTimer((prev) => ({
      ...prev,
      paused: false,
      completed: true,
      endTime: null,
      remainingMs: 0,
    }));
  }, []);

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

  // Retry pending offline payloads (workouts, nutrition logs, weight, steps, burns, edits/deletes)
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
        if (!silent) showToast('Resolved pending logs in Mock Mode', 'info');
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!silent) showToast('Still offline — will auto-sync when connected', 'warning');
        return;
      }

      retryingRef.current = true;
      setIsRetryingOffline(true);

      const remainingSets: OfflineQueueEntry[] = [];
      const remainingMeals: OfflineNutritionEntry[] = [];
      const remainingMisc: OfflineMiscEntry[] = [];
      let syncedCount = 0;

      for (const item of currentPending) {
        try {
          const res = await postLoggedSet(trimmedUrl, { ...item.payload, isRetry: true });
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
          remainingSets.push(item);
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
          remainingMeals.push(mealItem);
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
          if (!isLegacyUnsupportedEndpointError(err)) {
            remainingMisc.push(miscItem);
          }
        }
      }

      setOfflineQueue(remainingSets);
      setOfflineNutrition(remainingMeals);
      setOfflineMisc(remainingMisc);
      retryingRef.current = false;
      setIsRetryingOffline(false);

      const totalRemaining =
        remainingSets.length + remainingMeals.length + remainingMisc.length;
      if (syncedCount > 0 && totalRemaining === 0) {
        showToast(
          `Synced ${syncedCount} pending item${syncedCount === 1 ? '' : 's'}!`,
          'success'
        );
      } else if (syncedCount > 0 && totalRemaining > 0) {
        showToast(
          `Synced ${syncedCount}, ${totalRemaining} still pending`,
          'warning'
        );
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
    [
      enqueueMiscSync,
      settings.apiUrl,
      settings.calorieTarget,
      settings.proteinTarget,
    ]
  );

  // Fetch queue + exercise list from Apps Script or Mock Mode
  const syncQueue = useCallback(
    async (
      overrideUrl?: string,
      announce = false,
      options?: { mergeLocalLibrary?: boolean; skipTargetsRestore?: boolean }
    ) => {
      const targetUrl = overrideUrl !== undefined ? overrideUrl : settings.apiUrl;
      setIsSyncing(true);
      try {
        const data = await fetchQueueAndExercises(targetUrl);
        setQueue(data.queue);
        if (data.exercises.length > 0) {
          setExercises(data.exercises);
        }
        if (!targetUrl.trim()) {
          setSheetSchemaVersion(null);
          setWeeklyStats(null);
          clearCachedStats();
          saveCachedQueue([]);
          saveLibrarySynced(false);
        } else {
          setSheetSchemaVersion(data.schemaVersion ?? 1);
          if (data.stats) {
            setWeeklyStats(data.stats);
            setLocallyAuthoritativeDates([]);
          }
        }

        // Merge multi-day individual meals, workouts, weights, steps & burns from Google Sheets
        if (targetUrl.trim() && data.history) {
          const hist = data.history;

          if (hist.meals && hist.meals.length > 0) {
            const pendingMiscNow = loadOfflineMisc();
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
              const additions: NutritionLogEntry[] = [];
              for (const rm of hist.meals!) {
                const delSig = `${rm.date}|${rm.name.trim().toLowerCase()}|${rm.calories}|${rm.time}`;
                if (
                  pendingDeletedMealIds.has(rm.entryId) ||
                  pendingDeletedMealSigs.has(delSig) ||
                  pendingUpdatedMealIds.has(rm.entryId) ||
                  (rm.row !== undefined && pendingUpdatedMealRows.has(`${rm.date}|${rm.row}`))
                ) {
                  continue;
                }
                const exists = prev.some(
                  (e) =>
                    e.localId === rm.entryId ||
                    e.payload.entryId === rm.entryId ||
                    (rm.row !== undefined &&
                      e.row === rm.row &&
                      e.payload.date === rm.date) ||
                    (e.payload.date === rm.date &&
                      e.payload.name.trim().toLowerCase() === rm.name.trim().toLowerCase() &&
                      e.payload.calories === rm.calories &&
                      e.payload.time === rm.time)
                );
                if (!exists) {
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

                  additions.push({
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
                    },
                  });
                }
              }
              return additions.length > 0 ? [...prev, ...additions] : prev;
            });
          }

          if (hist.lifts && hist.lifts.length > 0) {
            const deletedLiftSet = new Set(loadDeletedLiftKeys());
            const pendingMiscNow = loadOfflineMisc();
            const pendingUpdatedLiftRows = new Set<string>();
            const pendingDeletedLiftRows = new Set<string>();
            for (const item of pendingMiscNow) {
              if (item.payload.type === 'delete_set') {
                if (item.payload.tab && item.payload.row !== undefined) {
                  pendingDeletedLiftRows.add(`${item.payload.tab}|${item.payload.row}`);
                }
                deletedLiftSet.add(
                  makeLiftSignature(
                    item.payload.date,
                    item.payload.exercise,
                    item.payload.sets,
                    item.payload.reps,
                    item.payload.weight
                  )
                );
              } else if (item.payload.type === 'update_set') {
                if (item.payload.tab && item.payload.row !== undefined) {
                  pendingUpdatedLiftRows.add(`${item.payload.tab}|${item.payload.row}`);
                }
              }
            }

            setSessionLog((prev) => {
              const additions: SessionLogEntry[] = [];
              for (const rl of hist.lifts!) {
                const tabRowKey = `${rl.tab}|${rl.row}`;
                const liftSig = makeLiftSignature(
                  rl.date,
                  rl.exercise,
                  rl.sets,
                  rl.reps,
                  rl.weight
                );
                if (
                  deletedLiftSet.has(`row:${tabRowKey}`) ||
                  deletedLiftSet.has(liftSig) ||
                  pendingDeletedLiftRows.has(tabRowKey) ||
                  pendingUpdatedLiftRows.has(tabRowKey)
                ) {
                  continue;
                }
                const exists = prev.some(
                  (e) =>
                    (e.tab === rl.tab && e.row === rl.row) ||
                    (e.payload.date === rl.date &&
                      e.payload.exercise.trim().toLowerCase() ===
                        rl.exercise.trim().toLowerCase() &&
                      e.payload.sets === rl.sets &&
                      e.payload.reps === rl.reps &&
                      e.payload.weight === rl.weight)
                );
                if (!exists) {
                  additions.push({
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
              return additions.length > 0 ? [...prev, ...additions] : prev;
            });
          }

          if (hist.weights && hist.weights.length > 0) {
            setWeightLog((prev) => {
              const seen = new Set(prev.map((w) => w.date));
              const additions: WeightLogEntry[] = [];
              for (const rw of hist.weights!) {
                if (!seen.has(rw.date)) {
                  seen.add(rw.date);
                  additions.push({
                    date: rw.date,
                    weight: rw.weight,
                    notes: rw.notes,
                    loggedAt: `${rw.date}T08:00:00.000Z`,
                    status: 'synced',
                    tab: rw.tab,
                  });
                }
              }
              if (additions.length === 0) return prev;
              return [...prev, ...additions].sort((a, b) => b.date.localeCompare(a.date));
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
                      weightUsed: 200,
                      countInBudget: ra.countInBudget,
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
              const seenNames = new Set(
                remoteMeals.map((m) => m.name.trim().toLowerCase())
              );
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
        const message =
          err instanceof Error && err.name === 'AbortError'
            ? 'Sync timed out — showing cached queue'
            : 'Could not reach Sheets — showing cached queue';
        showToast(message, 'warning');
      } finally {
        setIsSyncing(false);
      }
    },
    [pushLibraryToCloud, settings.apiUrl, showToast]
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
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [retryOfflineQueue]);

  const bestWeightByExercise = useMemo(
    () => buildBestWeightByExercise(sessionLog, weeklyStats?.prs),
    [sessionLog, weeklyStats?.prs]
  );

  // Core Log Set handler (works for both Queue cards and Add Exercise sheet)
  const handleLogSet = useCallback(
    (rawPayload: LogSetPayload, removeQueueId?: string) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);

      const prevBest =
        bestWeightByExercise.get(normalizeExerciseKey(rawPayload.exercise)) ?? 0;
      const isNewPr = prevBest > 0 && rawPayload.weight > prevBest;
      if (isNewPr) {
        triggerHaptic([40, 60, 90], settings.hapticsEnabled);
      }
      const prLabel = isNewPr
        ? `🏆 New PR! ${rawPayload.exercise} ${rawPayload.weight} lb (${formatWeightDelta(
            rawPayload.weight - prevBest
          )})`
        : null;

      const localId = makeLocalId();
      const payload: LogSetPayload = {
        ...rawPayload,
        entryId: localId,
      };

      // 1. Optimistically remove card from queue
      if (removeQueueId) {
        setQueue((prev) => prev.filter((item) => item.id !== removeQueueId));
      }

      // 2. Start Rest Timer immediately (only when logging a live set for today)
      if (payload.date === getTodayISO()) {
        startRestTimer(settings.defaultRestSeconds);
      }

      // 3. Optimistically record in Session Log
      const mock = settings.apiUrl.trim() === '';
      const initialEntry: SessionLogEntry = {
        localId,
        loggedAt: new Date().toISOString(),
        payload,
        status: mock ? 'mock' : 'pending',
        tab: mock ? 'Mock Mode' : undefined,
      };
      setSessionLog((prev) => [initialEntry, ...prev]);

      // 4. Mock Mode fast path
      if (mock) {
        showToast(prLabel ?? 'Logged locally', 'success');
        return;
      }

      // 5. Offline fast path
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const offlineEntry: OfflineQueueEntry = {
          localId,
          queuedAt: new Date().toISOString(),
          payload,
        };
        setOfflineQueue((prev) => [...prev, offlineEntry]);
        showToast(
          prLabel ? `${prLabel} · saved offline` : 'Offline — saved locally to retry',
          'warning'
        );
        return;
      }

      // 6. Live Google Apps Script POST
      showToast(prLabel ?? `Logging ${payload.exercise}...`, isNewPr ? 'success' : 'info');
      void postLoggedSet(settings.apiUrl, payload)
        .then((res) => {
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
            prLabel ?? (res.tab ? `Logged to ${res.tab}` : 'Logged to Google Sheets'),
            'success'
          );
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'Network error';
          setOfflineQueue((prev) => [
            ...prev,
            { localId, queuedAt: new Date().toISOString(), payload },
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
    },
    [bestWeightByExercise, settings, showToast, startRestTimer]
  );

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
      if (m.payload.type === 'weight') {
        existingWeightDates.add(m.payload.date);
      } else if (m.payload.type === 'steps') {
        existingStepDates.add(m.payload.date);
      } else if (m.payload.type === 'activity') {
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
              weightUsed: currentWeightLbRef.current,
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
  }, []);

  const handleRefresh = useCallback(() => {
    triggerHaptic(12, settings.hapticsEnabled);
    if (isNativeAndroidApp()) {
      void syncNativeStepsRef.current?.(false, false);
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
    isMockMode,
    isOnline,
    promoteLocalLogsForCloudSync,
    retryOfflineQueue,
    settings.apiUrl,
    settings.hapticsEnabled,
    syncQueue,
  ]);

  const handleStartIntermediateSetRest = useCallback(
    (exerciseName: string, setNumber: number, totalSets: number) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);
      startRestTimer(settings.defaultRestSeconds);
      showToast(
        `${exerciseName} — Set ${setNumber}/${totalSets} done · Rest started`,
        'success'
      );
    },
    [
      settings.defaultRestSeconds,
      settings.hapticsEnabled,
      settings.soundEnabled,
      showToast,
      startRestTimer,
    ]
  );

  const handleSaveSettings = useCallback(
    (next: AppSettings) => {
      const trimmedNext = next.apiUrl.trim();
      const urlChanged = trimmedNext !== settings.apiUrl.trim();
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
      settings.apiUrl,
      settings.calorieTarget,
      settings.proteinTarget,
      showToast,
      syncQueue,
    ]
  );

  const handleTestSheetUrl = useCallback(
    (candidateUrl: string) => {
      const trimmed = candidateUrl.trim();
      if (!trimmed) return;
      const nextSettings = { ...settings, apiUrl: trimmed };
      setSettings(nextSettings);
      saveSettings(nextSettings);
      promoteLocalLogsForCloudSync();
      void syncQueue(trimmed, true, { mergeLocalLibrary: true }).then(() => {
        void retryOfflineQueue(false, trimmed);
      });
    },
    [promoteLocalLogsForCloudSync, retryOfflineQueue, settings, syncQueue]
  );

  const handleClearSession = useCallback(() => {
    triggerHaptic(15, settings.hapticsEnabled);
    setSessionLog([]);
    showToast('Session log cleared', 'info');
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

      if (target) {
        const liftSig = makeLiftSignature(
          target.payload.date,
          target.payload.exercise,
          target.payload.sets,
          target.payload.reps,
          target.payload.weight
        );
        const rowKey =
          target.tab && target.row !== undefined ? `row:${target.tab}|${target.row}` : null;
        setDeletedLiftKeys((prev) => {
          const next = [...prev, liftSig];
          if (rowKey) next.push(rowKey);
          return Array.from(new Set(next));
        });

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
    (rawPayload: NutritionLogPayload, options?: { customSuccessToast?: string }) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);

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
        showToast(
          options?.customSuccessToast ?? `Logged ${payload.calories} kcal`,
          'success'
        );
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setOfflineNutrition((prev) => [
          ...prev,
          { localId, queuedAt: new Date().toISOString(), payload },
        ]);
        showToast('Offline — meal saved locally to retry', 'warning');
        return;
      }

      showToast(
        options?.customSuccessToast ?? `Logging ${payload.name}...`,
        options?.customSuccessToast ? 'success' : 'info'
      );
      void postNutritionLog(settings.apiUrl, payload)
        .then((res) => {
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
          showToast(
            options?.customSuccessToast ??
              (res.tab ? `Logged to ${res.tab}` : `Logged ${payload.calories} kcal`),
            'success'
          );
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'Network error';
          setOfflineNutrition((prev) => [
            ...prev,
            { localId, queuedAt: new Date().toISOString(), payload },
          ]);
          setNutritionLog((prev) =>
            prev.map((entry) =>
              entry.localId === localId
                ? { ...entry, status: 'pending', lastError: msg }
                : entry
            )
          );
          showToast('Meal sync failed — saved offline to retry', 'warning');
        });
    },
    [
      applyDailyNutritionDelta,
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

      // If still waiting in offlineNutrition, update its queued payload directly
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
          next[idx] = {
            ...next[idx],
            ...mealData,
            name: cleanName,
          };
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
        servingLabel:
          safeMult !== 1 ? `${safeMult} × ${saved.servingLabel}` : saved.servingLabel,
        source: 'saved',
        notes: saved.notes,
      };

      const now = new Date().toISOString();
      setSavedMeals((prev) =>
        prev.map((m) =>
          m.id === saved.id
            ? { ...m, useCount: m.useCount + 1, lastUsedAt: now }
            : m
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

  const handleExportBackup = useCallback(() => {
    const backup: LiftLogBackupData = {
      version: 2,
      exportedAt: new Date().toISOString(),
      savedMeals,
      customBarcodes,
      calorieTarget: settings.calorieTarget,
      proteinTarget: settings.proteinTarget,
      defaultRestSeconds: settings.defaultRestSeconds,
      soundEnabled: settings.soundEnabled,
      hapticsEnabled: settings.hapticsEnabled,
      nutritionLog,
      sessionLog,
      weightLog,
      stepsByDate,
      activityBurnLog,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `liftlog-backup-${getTodayISO()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Downloaded full LiftLog backup', 'success');
  }, [
    activityBurnLog,
    customBarcodes,
    nutritionLog,
    savedMeals,
    sessionLog,
    settings.calorieTarget,
    settings.defaultRestSeconds,
    settings.hapticsEnabled,
    settings.proteinTarget,
    settings.soundEnabled,
    showToast,
    stepsByDate,
    weightLog,
  ]);

  const handleImportBackup = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result)) as Partial<LiftLogBackupData>;
          const incomingMeals = Array.isArray(parsed.savedMeals) ? parsed.savedMeals : [];
          const incomingCodes =
            parsed.customBarcodes && typeof parsed.customBarcodes === 'object'
              ? parsed.customBarcodes
              : {};

          const nextBarcodes = { ...customBarcodes, ...incomingCodes };
          setCustomBarcodes(nextBarcodes);

          let mergedMeals = [...savedMeals];
          const seenMealNames = new Set(mergedMeals.map((m) => m.name.trim().toLowerCase()));
          for (const m of incomingMeals) {
            if (m?.name && !seenMealNames.has(m.name.trim().toLowerCase())) {
              seenMealNames.add(m.name.trim().toLowerCase());
              mergedMeals = [...mergedMeals, m];
            }
          }
          setSavedMeals(mergedMeals);

          let importedLogsCount = 0;
          if (Array.isArray(parsed.nutritionLog) && parsed.nutritionLog.length > 0) {
            setNutritionLog((prev) => {
              const seenIds = new Set(prev.map((e) => e.localId));
              const additions = parsed.nutritionLog!.filter(
                (e) => e?.localId && !seenIds.has(e.localId)
              );
              importedLogsCount += additions.length;
              return additions.length > 0 ? [...prev, ...additions] : prev;
            });
          }

          if (Array.isArray(parsed.sessionLog) && parsed.sessionLog.length > 0) {
            setSessionLog((prev) => {
              const seenIds = new Set(prev.map((e) => e.localId));
              const additions = parsed.sessionLog!.filter(
                (e) => e?.localId && !seenIds.has(e.localId)
              );
              importedLogsCount += additions.length;
              return additions.length > 0 ? [...prev, ...additions] : prev;
            });
          }

          if (Array.isArray(parsed.weightLog) && parsed.weightLog.length > 0) {
            setWeightLog((prev) => {
              const seenDates = new Set(prev.map((w) => w.date));
              const additions = parsed.weightLog!.filter(
                (w) => w?.date && !seenDates.has(w.date)
              );
              importedLogsCount += additions.length;
              return additions.length > 0
                ? [...prev, ...additions].sort((a, b) => b.date.localeCompare(a.date))
                : prev;
            });
          }

          if (parsed.stepsByDate && typeof parsed.stepsByDate === 'object') {
            setStepsByDate((prev) => {
              let changed = false;
              const next = { ...prev };
              for (const [dateKey, st] of Object.entries(parsed.stepsByDate!)) {
                if (st && (!next[dateKey] || st.steps > next[dateKey].steps)) {
                  next[dateKey] = st;
                  changed = true;
                  importedLogsCount += 1;
                }
              }
              return changed ? next : prev;
            });
          }

          if (Array.isArray(parsed.activityBurnLog) && parsed.activityBurnLog.length > 0) {
            setActivityBurnLog((prev) => {
              const seenIds = new Set(prev.map((a) => a.localId));
              const additions = parsed.activityBurnLog!.filter(
                (a) => a?.localId && !seenIds.has(a.localId)
              );
              importedLogsCount += additions.length;
              return additions.length > 0 ? [...prev, ...additions] : prev;
            });
          }

          const nextTargets =
            typeof parsed.calorieTarget === 'number' ||
            typeof parsed.proteinTarget === 'number' ||
            typeof parsed.defaultRestSeconds === 'number' ||
            typeof parsed.soundEnabled === 'boolean' ||
            typeof parsed.hapticsEnabled === 'boolean'
              ? {
                  calorieTarget:
                    typeof parsed.calorieTarget === 'number' && parsed.calorieTarget >= 500
                      ? Math.round(parsed.calorieTarget)
                      : settings.calorieTarget,
                  proteinTarget:
                    typeof parsed.proteinTarget === 'number' && parsed.proteinTarget >= 20
                      ? Math.round(parsed.proteinTarget)
                      : settings.proteinTarget,
                }
              : undefined;

          if (nextTargets) {
            const nextSettings: AppSettings = {
              ...settings,
              calorieTarget: nextTargets.calorieTarget,
              proteinTarget: nextTargets.proteinTarget,
              defaultRestSeconds:
                typeof parsed.defaultRestSeconds === 'number' && parsed.defaultRestSeconds >= 15
                  ? parsed.defaultRestSeconds
                  : settings.defaultRestSeconds,
              soundEnabled:
                typeof parsed.soundEnabled === 'boolean'
                  ? parsed.soundEnabled
                  : settings.soundEnabled,
              hapticsEnabled:
                typeof parsed.hapticsEnabled === 'boolean'
                  ? parsed.hapticsEnabled
                  : settings.hapticsEnabled,
            };
            setSettings(nextSettings);
            saveSettings(nextSettings);
          }

          pushLibraryToCloud(mergedMeals, nextBarcodes, nextTargets);

          showToast(
            importedLogsCount > 0
              ? `Imported ${importedLogsCount} log entries, ${incomingMeals.length} meals & ${Object.keys(incomingCodes).length} codes`
              : `Imported ${incomingMeals.length} Quick Meals & ${Object.keys(incomingCodes).length} barcodes`,
            'success'
          );
        } catch {
          showToast('Invalid LiftLog backup JSON file', 'error');
        }
      };
      reader.readAsText(file);
    },
    [customBarcodes, pushLibraryToCloud, savedMeals, settings, showToast]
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

  const isSundayMorning = useMemo(() => {
    const now = new Date();
    return now.getDay() === 0 && now.getHours() < 13;
  }, []);

  const todayMealCount = useMemo(() => {
    const today = getTodayISO();
    return nutritionLog.filter((e) => e.payload.date === today).length;
  }, [nutritionLog]);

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

  const currentWeightLb = latestWeight?.weight ?? 202.5;
  const todayWeightLogged = latestWeight?.date === todayIso;

  useEffect(() => {
    todayIsoRef.current = todayIso;
  }, [todayIso]);

  useEffect(() => {
    stepsByDateRef.current = stepsByDate;
  }, [stepsByDate]);

  useEffect(() => {
    weeklyStatsRef.current = weeklyStats;
  }, [weeklyStats]);

  useEffect(() => {
    currentWeightLbRef.current = currentWeightLb;
  }, [currentWeightLb]);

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
        if ((idSig && deletedSet.has(idSig)) || deletedSet.has(valSig)) {
          continue;
        }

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
              countInBudget: sa.countInBudget,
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
    if (isMockMode || locallyAuthoritativeDates.includes(selectedNutritionDate)) {
      return null;
    }
    return (
      weeklyStats?.dailyNutrition?.find((d) => d.date === selectedNutritionDate) ?? null
    );
  }, [isMockMode, locallyAuthoritativeDates, selectedNutritionDate, weeklyStats?.dailyNutrition]);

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

      setWeightLog((prev) => [newEntry, ...prev.filter((w) => w.date !== date)]);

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
            prev.map((w) =>
              w.date === date ? { ...w, status: 'synced', tab: res.tab } : w
            )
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
      const weightUsed = currentWeightLbRef.current;
      const computedBurn =
        caloriesBurned > 0 ? caloriesBurned : calculateStepCalories(safeSteps, weightUsed);
      const stepsPayload = {
        type: 'steps' as const,
        date,
        steps: safeSteps,
        caloriesBurned: computedBurn,
        weightUsed,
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
          todaySteps: {
            date,
            steps: safeSteps,
            caloriesBurned: computedBurn,
          },
        };
      });

      if (mock) {
        if (!silent) {
          showToast(`${safeSteps.toLocaleString()} steps (+${computedBurn} kcal)`, 'success');
        }
        return;
      }

      if (skipCloudPost) {
        return;
      }

      if (stepCloudSyncTimerRef.current) {
        window.clearTimeout(stepCloudSyncTimerRef.current);
        stepCloudSyncTimerRef.current = null;
      }
      lastCloudSyncedStepsRef.current = { date, steps: safeSteps };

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
              `Synced ${safeSteps.toLocaleString()} steps (+${computedBurn} kcal)`,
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
      enqueueMiscSync,
      selectedNutritionDate,
      settings.apiUrl,
      settings.hapticsEnabled,
      showToast,
    ]
  );

  const handleLogActivityBurn = useCallback(
    (rawPayload: ActivityBurnPayload) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);
      const localId = makeLocalId();
      const payload: ActivityBurnPayload = {
        ...rawPayload,
        entryId: localId,
      };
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
        showToast(
          payload.countInBudget
            ? `Added +${payload.caloriesBurned} kcal burn`
            : `Logged ${payload.activity} burn`,
          'success'
        );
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
          showToast(`Synced +${payload.caloriesBurned} kcal workout burn`, 'success');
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

  const refreshHealthStatus = useCallback(async () => {
    if (!isNativeAndroidApp()) return;
    const status = await getNativeHealthStatus();
    if (status) {
      setHealthStatus(status);
    }
  }, []);

  const syncSamsungHealthHistory = useCallback(async () => {
    if (!isNativeAndroidApp()) return;
    const days = await readNativeStepsHistory(7);
    if (days.length === 0) return;

    const nowToday = getTodayISO();
    for (const day of days) {
      if (!day.available || day.steps <= 0) continue;
      const localSteps = stepsByDateRef.current[day.date]?.steps ?? 0;
      const sheetSteps =
        weeklyStatsRef.current?.todaySteps?.date === day.date
          ? weeklyStatsRef.current.todaySteps.steps
          : 0;
      const currentSteps = Math.max(localSteps, sheetSteps);
      if (day.steps > currentSteps) {
        const burn = calculateStepCalories(day.steps, currentWeightLbRef.current);
        handleSaveSteps(day.steps, burn, {
          dateOverride: day.date,
          source: 'health_sync',
          silent: true,
        });
      }
      if (day.date === nowToday && day.source) {
        setNativeStepSource(day.source);
      }
    }
  }, [handleSaveSteps]);

  // Sync Samsung Health (via Health Connect) or hardware pedometer steps when inside Android APK
  const handleSyncNativeSteps = useCallback(
    async (announce = true, promptPermission = true, targetDateOverride?: string) => {
      if (!isNativeAndroidApp()) return;
      const nowToday = getTodayISO();
      const targetDate = targetDateOverride || nowToday;
      const isToday = targetDate === nowToday;

      const res = await readNativePhoneSteps({
        promptPermission,
        date: targetDate,
      });
      void refreshHealthStatus();
      if (!res) return;

      if (res.source) {
        setNativeStepSource(res.source);
      }

      if (res.permissionDenied) {
        if (announce) {
          showToast(
            res.needsHealthConnect
              ? 'Connect Samsung Health (Health Connect) to sync steps'
              : 'Allow Physical Activity permission for phone steps',
            'warning'
          );
        }
        return;
      }

      if (res.available && (res.steps > 0 || !isToday)) {
        const localSteps = stepsByDateRef.current[targetDate]?.steps ?? 0;
        const sheetSteps =
          weeklyStatsRef.current?.todaySteps?.date === targetDate
            ? weeklyStatsRef.current.todaySteps.steps
            : 0;
        const currentSteps = Math.max(localSteps, sheetSteps);
        const isAuthoritativeHealth =
          res.source === 'samsung_health' || res.source === 'health_connect';

        if (res.steps > currentSteps || announce || (!isToday && isAuthoritativeHealth && res.steps > 0)) {
          const nextSteps = isAuthoritativeHealth && !isToday
            ? res.steps
            : Math.max(res.steps, currentSteps);
          const burn = calculateStepCalories(nextSteps, currentWeightLbRef.current);
          handleSaveSteps(nextSteps, burn, {
            dateOverride: targetDate,
            source: 'health_sync',
            silent: !announce,
          });
        }

        if (isToday && res.healthConnectGranted) {
          void syncSamsungHealthHistory();
        }
      } else if (announce) {
        if (res.healthConnectGranted && res.healthConnectZero) {
          showToast(
            'Enable Steps in Samsung Health → Settings → Health Connect',
            'info'
          );
        } else {
          showToast('Step sensor active — walk a few steps to update', 'info');
        }
      }
    },
    [handleSaveSteps, refreshHealthStatus, showToast, syncSamsungHealthHistory]
  );

  const handleConnectSamsungHealth = useCallback(async () => {
    if (!isNativeAndroidApp()) return;
    const res = await connectNativeSamsungHealth();
    void refreshHealthStatus();
    if (!res) return;

    if (res.reason === 'unsupported_android_version') {
      showToast('Health Connect requires Android 14+ (using phone sensor instead)', 'info');
      return;
    }

    if (res.granted) {
      if (res.source) {
        setNativeStepSource(res.source);
      }
      if (typeof res.steps === 'number' && res.steps > 0) {
        const nowToday = getTodayISO();
        const burn = calculateStepCalories(res.steps, currentWeightLbRef.current);
        handleSaveSteps(res.steps, burn, {
          dateOverride: nowToday,
          source: 'health_sync',
          silent: true,
        });
        showToast(
          `Synced ${res.steps.toLocaleString()} steps from Samsung Health!`,
          'success'
        );
      } else {
        showToast(
          'Connected! In Samsung Health → Settings → Health Connect, toggle Steps ON.',
          'info'
        );
      }
      void syncSamsungHealthHistory();
    } else if (res.openedSettings) {
      showToast('Allow "Steps" for LiftLog in Health Connect permissions', 'info');
    } else {
      showToast('Samsung Health permission not granted yet', 'warning');
    }
  }, [handleSaveSteps, refreshHealthStatus, showToast, syncSamsungHealthHistory]);

  useEffect(() => {
    syncNativeStepsRef.current = handleSyncNativeSteps;
  }, [handleSyncNativeSteps]);

  // Midnight rollover check (for long-lived Android singleTask sessions)
  useEffect(() => {
    const syncTodayIfRolledOver = () => {
      const fresh = getTodayISO();
      const prevToday = todayIsoRef.current;
      if (fresh !== prevToday) {
        todayIsoRef.current = fresh;
        setTodayIso(fresh);
        setSelectedNutritionDate((sel) => (sel === prevToday ? fresh : sel));
        if (isNativeAndroidApp()) {
          void handleSyncNativeSteps(false, false);
        }
      }
    };

    const intervalId = window.setInterval(() => {
      syncTodayIfRolledOver();
      if (document.visibilityState === 'visible' && isNativeAndroidApp()) {
        void handleSyncNativeSteps(false, false);
      }
    }, 60_000);
    const onFocus = () => {
      syncTodayIfRolledOver();
      if (isNativeAndroidApp()) {
        void handleSyncNativeSteps(false, false);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncTodayIfRolledOver();
        if (isNativeAndroidApp()) {
          void handleSyncNativeSteps(false, false);
        }
      } else if (document.visibilityState === 'hidden' && isNativeAndroidApp()) {
        // Flush any debounced live step update to Google Sheets before backgrounding
        if (stepCloudSyncTimerRef.current) {
          window.clearTimeout(stepCloudSyncTimerRef.current);
          stepCloudSyncTimerRef.current = null;
          const nowToday = getTodayISO();
          const cur = stepsByDateRef.current[nowToday];
          if (
            cur &&
            cur.steps > 0 &&
            (lastCloudSyncedStepsRef.current.date !== nowToday ||
              cur.steps > lastCloudSyncedStepsRef.current.steps)
          ) {
            handleSaveSteps(cur.steps, cur.caloriesBurned, {
              dateOverride: nowToday,
              source: 'health_sync',
              silent: true,
            });
          }
        }
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [handleSaveSteps, handleSyncNativeSteps]);

  // Auto-read Samsung Health / hardware steps on launch & stream live step updates while foregrounded
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    void refreshHealthStatus();
    void handleSyncNativeSteps(false, true);

    const unsubscribe = subscribeNativeStepUpdates((res) => {
      if (!res.available || res.steps <= 0) return;
      const nowToday = getTodayISO();
      const localSteps = stepsByDateRef.current[nowToday]?.steps ?? 0;
      const sheetSteps =
        weeklyStatsRef.current?.todaySteps?.date === nowToday
          ? weeklyStatsRef.current.todaySteps.steps
          : 0;
      const currentSteps = Math.max(localSteps, sheetSteps);
      if (res.steps <= currentSteps) return;

      const burn = calculateStepCalories(res.steps, currentWeightLbRef.current);
      const lastSynced = lastCloudSyncedStepsRef.current;
      const deltaFromCloud =
        lastSynced.date === nowToday ? res.steps - lastSynced.steps : res.steps;

      if (deltaFromCloud >= 250) {
        handleSaveSteps(res.steps, burn, {
          dateOverride: nowToday,
          source: 'health_sync',
          silent: true,
        });
      } else {
        handleSaveSteps(res.steps, burn, {
          dateOverride: nowToday,
          source: 'health_sync',
          silent: true,
          skipCloudPost: true,
        });
        if (stepCloudSyncTimerRef.current) {
          window.clearTimeout(stepCloudSyncTimerRef.current);
        }
        const capturedSteps = res.steps;
        const capturedBurn = burn;
        stepCloudSyncTimerRef.current = window.setTimeout(() => {
          stepCloudSyncTimerRef.current = null;
          handleSaveSteps(capturedSteps, capturedBurn, {
            dateOverride: nowToday,
            source: 'health_sync',
            silent: true,
          });
        }, 30_000);
      }
    });

    return () => {
      unsubscribe();
      if (stepCloudSyncTimerRef.current) {
        window.clearTimeout(stepCloudSyncTimerRef.current);
        stepCloudSyncTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push live daily totals to the Android Home Screen Widget whenever data changes
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    const todayEntries = nutritionLog.filter((e) => e.payload.date === todayIso);
    const foodCals = todayEntries.reduce((s, e) => s + e.payload.calories, 0);
    const foodPro = todayEntries.reduce((s, e) => s + e.payload.protein, 0);
    const workoutBurn = todayActivities.reduce(
      (s, a) => (a.payload.countInBudget ? s + a.payload.caloriesBurned : s),
      0
    );
    const totalBurn = todayStepsEntry.caloriesBurned + workoutBurn;
    const calLeft = settings.calorieTarget + totalBurn - foodCals;

    void syncAndroidHomeWidget({
      date: todayIso,
      caloriesLeft: calLeft,
      caloriesGoal: settings.calorieTarget,
      caloriesFood: foodCals,
      caloriesBurn: totalBurn,
      workoutBurn,
      protein: foodPro,
      proteinGoal: settings.proteinTarget,
      steps: todayStepsEntry.steps,
      weightLb: currentWeightLb,
      weight: latestWeight ? latestWeight.weight.toFixed(1) : '—',
    });
  }, [
    nutritionLog,
    todayIso,
    todayActivities,
    todayStepsEntry,
    settings.calorieTarget,
    settings.proteinTarget,
    latestWeight,
    currentWeightLb,
  ]);

  const nutritionPendingCount = offlineNutrition.length + offlineMisc.length;
  const totalPendingCount = offlineQueue.length + nutritionPendingCount;

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-zinc-950 text-zinc-50">
      <HeaderBar
        isMockMode={isMockMode}
        isOnline={isOnline}
        isSyncing={isSyncing}
        pendingCount={totalPendingCount}
        streak={computeStreak(sessionLog)}
        onRefresh={handleRefresh}
        onRetryOffline={() => void retryOfflineQueue(false)}
        onOpenSettings={() => setShowSettings(true)}
      />

      <Toast toast={toast} />

      {/* Main Scroll Area */}
      <main className="app-scroll relative flex-1">
        <div className="mx-auto max-w-lg px-3 pb-24 pt-3.5">
          {activeTab === 'queue' ? (
            <div className="space-y-3.5">
              {/* Sunday Morning Nutrition Recap Prompt */}
              {isSundayMorning && !dismissedSundayBanner && (
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-gradient-to-r from-amber-500/15 to-emerald-500/10 px-3.5 py-3">
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedSundayBanner(true);
                      setActiveTab('stats');
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <Sun className="h-5 w-5 shrink-0 text-amber-300" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-white">
                        Sunday Nutrition Recap Ready
                      </p>
                      <p className="truncate text-xs text-amber-200/85">
                        Tap to view your weekly calories, protein &amp; lifting stats
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedSundayBanner(true)}
                    className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-zinc-400 hover:text-white"
                  >
                    Hide
                  </button>
                </div>
              )}

              {/* Offline Pending Retry Banner on Home */}
              {offlineQueue.length > 0 && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-amber-300">
                      {offlineQueue.length} unsent set
                      {offlineQueue.length === 1 ? '' : 's'}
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
                <div className="flex flex-col items-center justify-center rounded-3xl border border-zinc-800/90 bg-zinc-900/70 px-6 py-14 text-center">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                    <CheckCircle2 className="h-9 w-9" />
                  </div>
                  <h2 className="text-xl font-extrabold tracking-tight text-white">
                    All sets logged!
                  </h2>
                  <p className="mt-1.5 max-w-xs text-sm text-zinc-400">
                    {isMockMode
                      ? 'Connect your Google Sheet in Settings to load your workout queue, or add an ad-hoc exercise below.'
                      : 'Your workout queue is clear. Add an ad-hoc exercise or refresh to check for new sets.'}
                  </p>

                  <div className="mt-6 flex w-full max-w-xs flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShowAddSheet(true)}
                      className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98]"
                    >
                      <Plus className="h-5 w-5" strokeWidth={2.8} />
                      <span>Add Ad-Hoc Exercise</span>
                    </button>

                    {isMockMode ? (
                      <button
                        type="button"
                        onClick={() => setShowSettings(true)}
                        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/80 px-4 text-sm font-bold text-zinc-100 transition hover:bg-zinc-800 active:scale-[0.98]"
                      >
                        <span>Connect Google Sheet</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleRefresh}
                        disabled={isSyncing}
                        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/80 px-4 text-sm font-bold text-zinc-100 transition hover:bg-zinc-800 active:scale-[0.98] disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-4 w-4 text-emerald-400 ${
                            isSyncing ? 'animate-spin' : ''
                          }`}
                        />
                        <span>Refresh Queue</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                queue.map((item) => (
                  <QueueCard
                    key={`${item.id}-${item.row ?? 'x'}`}
                    item={item}
                    bestWeight={bestWeightByExercise.get(
                      normalizeExerciseKey(item.exercise)
                    )}
                    hapticsEnabled={settings.hapticsEnabled}
                    onStartSetRest={handleStartIntermediateSetRest}
                    onLogSet={(payload, queueId) => handleLogSet(payload, queueId)}
                  />
                ))
              )}
            </div>
          ) : activeTab === 'nutrition' ? (
            <div className="space-y-3.5">
              {/* Sunday Morning Nutrition Recap Prompt on Home */}
              {isSundayMorning && !dismissedSundayBanner && (
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-gradient-to-r from-amber-500/15 to-emerald-500/10 px-3.5 py-3">
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedSundayBanner(true);
                      setActiveTab('stats');
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <Sun className="h-5 w-5 shrink-0 text-amber-300" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-white">
                        Sunday Nutrition Recap Ready
                      </p>
                      <p className="truncate text-xs text-amber-200/85">
                        Tap to view your weekly calories, protein &amp; lifting stats
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedSundayBanner(true)}
                    className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-zinc-400 hover:text-white"
                  >
                    Hide
                  </button>
                </div>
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
              />
            </div>
          ) : activeTab === 'stats' ? (
            <StatsView
              stats={weeklyStats}
              nutritionLog={nutritionLog}
              locallyAuthoritativeDates={locallyAuthoritativeDates}
              sessionLog={sessionLog}
              calorieTarget={settings.calorieTarget}
              proteinTarget={settings.proteinTarget}
              isMockMode={isMockMode}
              isSyncing={isSyncing}
              onRefresh={handleRefresh}
              onCopyRecap={handleCopyRecap}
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
        </div>
      </main>

      {/* Floating "+ Add Exercise" Button */}
      {activeTab === 'queue' && (
        <div className="pointer-events-none relative mx-auto w-full max-w-lg">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(12, settings.hapticsEnabled);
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
        onAdd30s={handleAdd30sTimer}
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
      <AddExerciseSheet
        open={showAddSheet}
        exercises={exercises}
        sessionLog={sessionLog}
        bestWeightByExercise={bestWeightByExercise}
        targetDate={activeTab === 'nutrition' ? selectedNutritionDate : todayIso}
        editingEntry={editingLiftEntry}
        hapticsEnabled={settings.hapticsEnabled}
        onClose={() => {
          setShowAddSheet(false);
          setEditingLiftEntry(null);
        }}
        onLogExercise={(payload) => handleLogSet(payload)}
        onUpdateExercise={handleUpdateLift}
      />

      <AddMealSheet
        open={showAddMeal}
        initialMode={addMealMode}
        targetDate={selectedNutritionDate}
        editingEntry={editingMealEntry}
        savedMeals={savedMeals}
        geminiApiKey={settings.geminiApiKey}
        soundEnabled={settings.soundEnabled}
        hapticsEnabled={settings.hapticsEnabled}
        onClose={() => {
          setShowAddMeal(false);
          setEditingMealEntry(null);
        }}
        onOpenSettings={() => setShowSettings(true)}
        onLogMeal={handleLogMeal}
        onUpdateMeal={handleUpdateMeal}
        onSaveMeal={handleSaveMeal}
        onSaveCustomBarcode={handleSaveCustomBarcode}
        onQuickLogSavedMeal={handleQuickLogSavedMeal}
        onDeleteSavedMeal={handleDeleteSavedMeal}
      />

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
        onSave={handleSaveSettings}
        onTestSheetUrl={handleTestSheetUrl}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
      />
    </div>
  );
}

export default App;
