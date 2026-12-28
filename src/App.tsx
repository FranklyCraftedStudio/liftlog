import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CloudUpload, Heart, Plus, RefreshCw, Sun } from 'lucide-react';
import { AddExerciseSheet } from './components/AddExerciseSheet';
import { AddMealSheet, type AddMealInitialMode } from './components/AddMealSheet';
import { BottomNav } from './components/BottomNav';
import { HeaderBar } from './components/HeaderBar';
import { HeartRateModal } from './components/HeartRateModal';
import { MovementSheet } from './components/MovementSheet';
import { NutritionView } from './components/NutritionView';
import { QueueCard } from './components/QueueCard';
import { RestTimerBanner, type RestTimerState } from './components/RestTimerBanner';
import { SessionLogView } from './components/SessionLogView';
import { SettingsModal } from './components/SettingsModal';
import { StatsView } from './components/StatsView';
import { Toast } from './components/Toast';
import { calculateStepCalories, getTodayISO } from './config';
import {
  fetchQueueAndExercises,
  postActivityBurn,
  postLoggedSet,
  postNutritionLog,
  postStepsLog,
  postWeightLog,
} from './services/api';
import type {
  ActiveTab,
  ActivityBurnEntry,
  ActivityBurnPayload,
  AppSettings,
  BarcodeProduct,
  LogSetPayload,
  NutritionLogEntry,
  NutritionLogPayload,
  OfflineNutritionEntry,
  OfflineQueueEntry,
  QueueItem,
  SavedMeal,
  SessionLogEntry,
  StepsLogEntry,
  ToastMessage,
  WeeklyStatsData,
  WeightLogEntry,
} from './types';
import { playLogConfirmCue, triggerHaptic, unlockAudio } from './utils/feedback';
import {
  connectHeartRateMonitor,
  getHeartRateZone,
  isWebBluetoothSupported,
  type HeartRateConnection,
  type HeartRateStatus,
} from './utils/heartRate';
import {
  isNativeAndroidApp,
  readNativePhoneSteps,
  syncAndroidHomeWidget,
} from './utils/nativeBridge';
import {
  loadActivityBurnLog,
  loadCachedExercises,
  loadCachedQueue,
  loadCachedStats,
  loadLastSyncAt,
  loadNutritionLog,
  loadOfflineNutrition,
  loadOfflineQueue,
  loadSavedMeals,
  loadSessionLog,
  loadSettings,
  loadStepsLog,
  loadWeightLog,
  saveActivityBurnLog,
  saveCachedExercises,
  saveCachedQueue,
  saveCachedStats,
  saveCustomBarcodeProduct,
  saveLastSyncAt,
  saveNutritionLog,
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
  const [queue, setQueue] = useState<QueueItem[]>(() => loadCachedQueue() ?? []);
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
  const [savedMeals, setSavedMeals] = useState<SavedMeal[]>(() => loadSavedMeals());
  const [weeklyStats, setWeeklyStats] = useState<WeeklyStatsData | null>(() =>
    loadCachedStats()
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
  const [showHeartRate, setShowHeartRate] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [restTimer, setRestTimer] = useState<RestTimerState>(INITIAL_TIMER);

  // Web Bluetooth Heart Rate state
  const [hrStatus, setHrStatus] = useState<HeartRateStatus>(() =>
    isWebBluetoothSupported() ? 'disconnected' : 'unsupported'
  );
  const [hrDeviceName, setHrDeviceName] = useState<string | null>(null);
  const [currentBpm, setCurrentBpm] = useState<number | null>(null);
  const [hrSamples, setHrSamples] = useState<number[]>([]);
  const [hrError, setHrError] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const retryingRef = useRef<boolean>(false);
  const hrConnRef = useRef<HeartRateConnection | null>(null);
  const hrSamplesRef = useRef<number[]>([]);
  const currentBpmRef = useRef<number | null>(null);

  const isMockMode = settings.apiUrl.trim() === '';

  const { exerciseAvgBpm, exercisePeakBpm } = useMemo(() => {
    if (hrSamples.length === 0) {
      return { exerciseAvgBpm: currentBpm, exercisePeakBpm: currentBpm };
    }
    let sum = 0;
    let peak = hrSamples[0];
    for (const sample of hrSamples) {
      sum += sample;
      if (sample > peak) peak = sample;
    }
    return {
      exerciseAvgBpm: Math.round(sum / hrSamples.length),
      exercisePeakBpm: peak,
    };
  }, [hrSamples, currentBpm]);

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

  // Retry pending offline payloads (both workouts and nutrition logs)
  const retryOfflineQueue = useCallback(
    async (silent = false) => {
      if (retryingRef.current) return;
      const currentPending = loadOfflineQueue();
      const currentPendingMeals = loadOfflineNutrition();
      if (currentPending.length === 0 && currentPendingMeals.length === 0) return;

      const trimmedUrl = settings.apiUrl.trim();
      if (!trimmedUrl) {
        setOfflineQueue([]);
        setOfflineNutrition([]);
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
      let syncedCount = 0;

      for (const item of currentPending) {
        try {
          const res = await postLoggedSet(trimmedUrl, item.payload);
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

      setOfflineQueue(remainingSets);
      setOfflineNutrition(remainingMeals);
      retryingRef.current = false;
      setIsRetryingOffline(false);

      const totalRemaining = remainingSets.length + remainingMeals.length;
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

  // Fetch queue + exercise list from Apps Script or Mock Mode
  const syncQueue = useCallback(
    async (overrideUrl?: string, announce = false) => {
      const targetUrl = overrideUrl !== undefined ? overrideUrl : settings.apiUrl;
      setIsSyncing(true);
      try {
        const data = await fetchQueueAndExercises(targetUrl);
        setQueue(data.queue);
        if (data.exercises.length > 0) {
          setExercises(data.exercises);
        }
        if (data.stats) {
          setWeeklyStats(data.stats);
        }
        const nowIso = new Date().toISOString();
        setLastSyncAt(nowIso);
        saveLastSyncAt(nowIso);
        setHasLoadedOnce(true);

        if (announce) {
          showToast(
            targetUrl.trim() === ''
              ? 'Loaded Mock Mode queue'
              : `Synced ${data.queue.length} queued set${data.queue.length === 1 ? '' : 's'}`,
            'info'
          );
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
    [settings.apiUrl, showToast]
  );

  // Initial load: fetch queue & auto-flush any pending offline sets if online
  useEffect(() => {
    void syncQueue(settings.apiUrl, false);
    if (
      settings.apiUrl.trim() !== '' &&
      typeof navigator !== 'undefined' &&
      navigator.onLine &&
      (loadOfflineQueue().length > 0 || loadOfflineNutrition().length > 0)
    ) {
      void retryOfflineQueue(false);
    }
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

  // Clean up BLE heart rate monitor on unmount
  useEffect(() => {
    return () => {
      hrConnRef.current?.disconnect();
      hrConnRef.current = null;
    };
  }, []);

  const handleResetExerciseHr = useCallback(() => {
    triggerHaptic(10, settings.hapticsEnabled);
    hrSamplesRef.current = [];
    setHrSamples([]);
    showToast('Exercise HR stats reset', 'info');
  }, [settings.hapticsEnabled, showToast]);

  const handleConnectHeartRate = useCallback(async () => {
    if (!isWebBluetoothSupported()) {
      setHrStatus('unsupported');
      return;
    }
    setHrError(null);
    setHrStatus('connecting');
    try {
      hrConnRef.current?.disconnect();
      const conn = await connectHeartRateMonitor({
        onBpm: (bpm) => {
          currentBpmRef.current = bpm;
          setCurrentBpm(bpm);
          const next =
            hrSamplesRef.current.length >= 3600
              ? [...hrSamplesRef.current.slice(-3599), bpm]
              : [...hrSamplesRef.current, bpm];
          hrSamplesRef.current = next;
          setHrSamples(next);
        },
        onDisconnect: () => {
          hrConnRef.current = null;
          currentBpmRef.current = null;
          setHrStatus('disconnected');
          setHrDeviceName(null);
          setCurrentBpm(null);
        },
      });
      hrConnRef.current = conn;
      hrSamplesRef.current = [];
      setHrSamples([]);
      setHrDeviceName(conn.deviceName);
      setHrStatus('connected');
      showToast(`Connected to ${conn.deviceName}`, 'success');
    } catch (err) {
      setHrStatus('disconnected');
      const isCancelled =
        err instanceof Error &&
        (err.name === 'NotFoundError' || /cancel/i.test(err.message));
      if (!isCancelled) {
        const msg = err instanceof Error ? err.message : 'Failed to connect heart rate monitor';
        setHrError(msg);
      }
    }
  }, [showToast]);

  const handleDisconnectHeartRate = useCallback(() => {
    triggerHaptic(12, settings.hapticsEnabled);
    hrConnRef.current?.disconnect();
    hrConnRef.current = null;
    hrSamplesRef.current = [];
    currentBpmRef.current = null;
    setHrSamples([]);
    setCurrentBpm(null);
    setHrDeviceName(null);
    setHrStatus('disconnected');
    showToast('Heart rate monitor disconnected', 'info');
  }, [settings.hapticsEnabled, showToast]);

  // Core Log Set handler (works for both Queue cards and Add Exercise sheet)
  const handleLogSet = useCallback(
    (rawPayload: LogSetPayload, removeQueueId?: string) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);

      // Attach live exercise Avg & Peak BPM if BLE HR monitor is streaming
      let payload: LogSetPayload = rawPayload;
      const samples = hrSamplesRef.current;
      const fallbackBpm = currentBpmRef.current;
      if (hrStatus === 'connected' && (samples.length > 0 || fallbackBpm !== null)) {
        const avgHr =
          samples.length > 0
            ? Math.round(samples.reduce((s, n) => s + n, 0) / samples.length)
            : (fallbackBpm as number);
        const peakHr =
          samples.length > 0 ? Math.max(...samples) : (fallbackBpm as number);
        const hrTag = `HR: avg ${avgHr} / peak ${peakHr} bpm`;
        const mergedNotes = rawPayload.notes.trim()
          ? `${rawPayload.notes.trim()} · ${hrTag}`
          : hrTag;
        payload = {
          ...rawPayload,
          avgHr,
          peakHr,
          notes: mergedNotes,
        };
        // Reset per-exercise HR window for the next exercise
        hrSamplesRef.current = [];
        setHrSamples([]);
      }

      // 1. Optimistically remove card from queue
      if (removeQueueId) {
        setQueue((prev) => prev.filter((item) => item.id !== removeQueueId));
      }

      // 2. Start Rest Timer immediately
      startRestTimer(settings.defaultRestSeconds);

      // 3. Optimistically record in Session Log
      const localId = makeLocalId();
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
        showToast('Logged (Mock Mode)', 'success');
        void postLoggedSet('', payload);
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
        showToast('Offline — saved locally to retry', 'warning');
        return;
      }

      // 6. Live Google Apps Script POST
      showToast(`Logging ${payload.exercise}...`, 'info');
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
            res.tab ? `Logged to ${res.tab}` : 'Logged to Google Sheets',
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
    [hrStatus, settings, showToast, startRestTimer]
  );

  const handleRefresh = useCallback(() => {
    triggerHaptic(12, settings.hapticsEnabled);
    if ((offlineQueue.length > 0 || offlineNutrition.length > 0) && !isMockMode && isOnline) {
      void retryOfflineQueue(true);
    }
    void syncQueue(settings.apiUrl, true);
  }, [
    isMockMode,
    isOnline,
    offlineNutrition.length,
    offlineQueue.length,
    retryOfflineQueue,
    settings.apiUrl,
    settings.hapticsEnabled,
    syncQueue,
  ]);

  const handleSaveSettings = useCallback(
    (next: AppSettings) => {
      const urlChanged = next.apiUrl.trim() !== settings.apiUrl.trim();
      setSettings(next);
      saveSettings(next);
      showToast(
        next.apiUrl.trim() === '' ? 'Settings saved (Mock Mode)' : 'Settings saved',
        'success'
      );
      if (urlChanged) {
        void syncQueue(next.apiUrl, true);
      }
    },
    [settings.apiUrl, showToast, syncQueue]
  );

  const handleClearSession = useCallback(() => {
    triggerHaptic(15, settings.hapticsEnabled);
    setSessionLog([]);
    showToast('Session log cleared', 'info');
  }, [settings.hapticsEnabled, showToast]);

  const handleLogMeal = useCallback(
    (payload: NutritionLogPayload) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);

      const localId = makeLocalId();
      const mock = settings.apiUrl.trim() === '';
      const initialEntry: NutritionLogEntry = {
        localId,
        loggedAt: new Date().toISOString(),
        payload,
        status: mock ? 'mock' : 'pending',
        tab: mock ? 'Mock Mode' : undefined,
      };
      setNutritionLog((prev) => [initialEntry, ...prev]);

      if (mock) {
        showToast(`Logged ${payload.calories} kcal (Mock Mode)`, 'success');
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

      showToast(`Logging ${payload.name}...`, 'info');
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
            res.tab ? `Logged to ${res.tab}` : `Logged ${payload.calories} kcal`,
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
          showToast('Meal sync failed — update Apps Script or retry later', 'warning');
        });
    },
    [settings.apiUrl, settings.hapticsEnabled, settings.soundEnabled, showToast]
  );

  const handleDeleteNutritionEntry = useCallback(
    (localId: string) => {
      triggerHaptic(12, settings.hapticsEnabled);
      setNutritionLog((prev) => prev.filter((e) => e.localId !== localId));
      setOfflineNutrition((prev) => prev.filter((e) => e.localId !== localId));
      showToast('Removed from local meal log', 'info');
    },
    [settings.hapticsEnabled, showToast]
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
        if (idx >= 0) {
          updatedExisting = true;
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            ...mealData,
            name: cleanName,
          };
          return next;
        }
        const created: SavedMeal = {
          ...mealData,
          name: cleanName,
          id: makeLocalId(),
          createdAt: now,
          useCount: 0,
        };
        return [created, ...prev];
      });

      showToast(
        updatedExisting ? `Updated "${cleanName}" in Quick Meals` : `Saved "${cleanName}" to Quick Meals`,
        'success'
      );
    },
    [settings.hapticsEnabled, showToast]
  );

  const handleDeleteSavedMeal = useCallback(
    (id: string) => {
      triggerHaptic(12, settings.hapticsEnabled);
      setSavedMeals((prev) => prev.filter((m) => m.id !== id));
      showToast('Removed from Quick Meals', 'info');
    },
    [settings.hapticsEnabled, showToast]
  );

  const handleQuickLogSavedMeal = useCallback(
    (saved: SavedMeal) => {
      const timeLabel = new Date().toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      });
      const payload: NutritionLogPayload = {
        type: 'nutrition',
        date: getTodayISO(),
        time: timeLabel,
        meal: saved.meal,
        name: saved.name,
        calories: saved.calories,
        protein: saved.protein,
        carbs: saved.carbs,
        fat: saved.fat,
        servingLabel: saved.servingLabel,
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
    [handleLogMeal]
  );

  const handleSaveCustomBarcode = useCallback(
    (customProd: BarcodeProduct, showToastNotification = true) => {
      triggerHaptic(12, settings.hapticsEnabled);
      saveCustomBarcodeProduct(customProd);
      if (showToastNotification) {
        showToast(`Saved nutrition for barcode ${customProd.barcode}`, 'success');
      }
    },
    [settings.hapticsEnabled, showToast]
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

  const todayIso = getTodayISO();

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

  const todayStepsEntry = useMemo(() => {
    const local = stepsByDate[todayIso];
    const sheet = weeklyStats?.todaySteps?.date === todayIso ? weeklyStats.todaySteps : null;
    if (local && sheet) {
      return local.steps >= sheet.steps
        ? { steps: local.steps, caloriesBurned: local.caloriesBurned }
        : { steps: sheet.steps, caloriesBurned: sheet.caloriesBurned };
    }
    if (local) return { steps: local.steps, caloriesBurned: local.caloriesBurned };
    if (sheet) return { steps: sheet.steps, caloriesBurned: sheet.caloriesBurned };
    return { steps: 0, caloriesBurned: 0 };
  }, [stepsByDate, todayIso, weeklyStats?.todaySteps]);

  const todayActivities = useMemo<ActivityBurnEntry[]>(() => {
    const localToday = activityBurnLog.filter((a) => a.payload.date === todayIso);
    const sheetActivities = weeklyStats?.todayActivities ?? [];
    if (sheetActivities.length === 0) return localToday;

    // Include any AI-pushed activities from Google Sheets that aren't already in local log
    const merged = [...localToday];
    for (let i = 0; i < sheetActivities.length; i++) {
      const sa = sheetActivities[i];
      if (sa.date !== todayIso) continue;
      const alreadyPresent = localToday.some(
        (l) =>
          l.payload.activity === sa.activity &&
          l.payload.durationMinutes === sa.durationMinutes &&
          l.payload.caloriesBurned === sa.caloriesBurned
      );
      if (!alreadyPresent) {
        merged.push({
          localId: `sheet-act-${i}-${sa.activity}`,
          loggedAt: new Date().toISOString(),
          status: 'synced',
          payload: {
            type: 'activity',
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
  }, [activityBurnLog, todayIso, weeklyStats?.todayActivities, currentWeightLb]);

  const handleLogWeight = useCallback(
    (weight: number, notes: string) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);
      const date = getTodayISO();
      const mock = settings.apiUrl.trim() === '';

      const newEntry: WeightLogEntry = {
        date,
        weight,
        notes,
        loggedAt: new Date().toISOString(),
        status: mock ? 'mock' : 'pending',
      };

      setWeightLog((prev) => [newEntry, ...prev.filter((w) => w.date !== date)]);

      if (mock) {
        showToast(`Logged ${weight.toFixed(1)} lb (Mock Mode)`, 'success');
        return;
      }

      showToast(`Logging ${weight.toFixed(1)} lb...`, 'info');
      void postWeightLog(settings.apiUrl, { type: 'weight', date, weight, notes })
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
          showToast('Saved weight locally — update Apps Script to sync', 'warning');
        });
    },
    [settings.apiUrl, settings.hapticsEnabled, settings.soundEnabled, showToast]
  );

  const handleSaveSteps = useCallback(
    (steps: number, caloriesBurned: number) => {
      triggerHaptic(15, settings.hapticsEnabled);
      const date = getTodayISO();
      const mock = settings.apiUrl.trim() === '';
      const computedBurn =
        caloriesBurned > 0 ? caloriesBurned : calculateStepCalories(steps, currentWeightLb);

      setStepsByDate((prev) => ({
        ...prev,
        [date]: {
          date,
          steps,
          caloriesBurned: computedBurn,
          updatedAt: new Date().toISOString(),
          status: mock ? 'mock' : 'pending',
        },
      }));

      if (mock) {
        showToast(`${steps.toLocaleString()} steps (+${computedBurn} kcal)`, 'success');
        return;
      }

      void postStepsLog(settings.apiUrl, {
        type: 'steps',
        date,
        steps,
        caloriesBurned: computedBurn,
        weightUsed: currentWeightLb,
        source: 'manual',
      })
        .then(() => {
          setStepsByDate((prev) =>
            prev[date] ? { ...prev, [date]: { ...prev[date], status: 'synced' } } : prev
          );
          showToast(`Synced ${steps.toLocaleString()} steps (+${computedBurn} kcal)`, 'success');
        })
        .catch(() => {
          showToast(`Saved ${steps.toLocaleString()} steps locally`, 'info');
        });
    },
    [currentWeightLb, settings.apiUrl, settings.hapticsEnabled, showToast]
  );

  const handleLogActivityBurn = useCallback(
    (payload: ActivityBurnPayload) => {
      unlockAudio();
      playLogConfirmCue(settings.soundEnabled, settings.hapticsEnabled);
      const localId = makeLocalId();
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
            ? `Added +${payload.caloriesBurned} kcal burn (Mock Mode)`
            : `Logged ${payload.activity} burn (Mock Mode)`,
          'success'
        );
        return;
      }

      void postActivityBurn(settings.apiUrl, payload)
        .then(() => {
          setActivityBurnLog((prev) =>
            prev.map((a) => (a.localId === localId ? { ...a, status: 'synced' } : a))
          );
          showToast(`Synced +${payload.caloriesBurned} kcal workout burn`, 'success');
        })
        .catch(() => {
          showToast('Saved workout burn locally — update Apps Script to sync', 'warning');
        });
    },
    [settings.apiUrl, settings.hapticsEnabled, settings.soundEnabled, showToast]
  );

  const handleDeleteActivityBurn = useCallback(
    (localId: string) => {
      triggerHaptic(10, settings.hapticsEnabled);
      setActivityBurnLog((prev) => prev.filter((a) => a.localId !== localId));
      showToast('Removed workout burn', 'info');
    },
    [settings.hapticsEnabled, showToast]
  );

  // Sync hardware pedometer steps when running inside the Android APK
  const handleSyncNativeSteps = useCallback(
    async (announce = true) => {
      if (!isNativeAndroidApp()) return;
      const res = await readNativePhoneSteps();
      if (!res) return;
      if (res.permissionDenied) {
        if (announce) {
          showToast('Allow Physical Activity permission for phone steps', 'warning');
        }
        return;
      }
      if (res.available && res.steps > 0) {
        const currentSteps = todayStepsEntry.steps;
        if (res.steps > currentSteps || announce) {
          const nextSteps = Math.max(res.steps, currentSteps);
          const burn = calculateStepCalories(nextSteps, currentWeightLb);
          handleSaveSteps(nextSteps, burn);
        }
      } else if (announce) {
        showToast('Step sensor active — walk a few steps to update', 'info');
      }
    },
    [currentWeightLb, handleSaveSteps, showToast, todayStepsEntry.steps]
  );

  // Auto-read hardware steps on launch inside Android APK
  useEffect(() => {
    if (isNativeAndroidApp()) {
      void handleSyncNativeSteps(false);
    }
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
      caloriesLeft: calLeft,
      caloriesGoal: settings.calorieTarget,
      caloriesFood: foodCals,
      caloriesBurn: totalBurn,
      protein: foodPro,
      proteinGoal: settings.proteinTarget,
      steps: todayStepsEntry.steps,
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
  ]);

  const totalPendingCount = offlineQueue.length + offlineNutrition.length;

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-zinc-950 text-zinc-50">
      <HeaderBar
        isMockMode={isMockMode}
        isOnline={isOnline}
        isSyncing={isSyncing}
        pendingCount={totalPendingCount}
        hrStatus={hrStatus}
        currentBpm={currentBpm}
        onRefresh={handleRefresh}
        onRetryOffline={() => void retryOfflineQueue(false)}
        onOpenHeartRate={() => setShowHeartRate(true)}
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

              {/* Live Heart Rate Strip when connected */}
              {hrStatus === 'connected' && (
                <button
                  type="button"
                  onClick={() => setShowHeartRate(true)}
                  className="flex w-full items-center justify-between gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-left transition active:scale-[0.99]"
                >
                  <div className="flex items-center gap-2">
                    <Heart className="h-4 w-4 shrink-0 fill-rose-500 text-rose-400 animate-pulse" />
                    <span className="text-sm font-extrabold tabular-nums text-white">
                      {currentBpm ?? '—'} bpm
                    </span>
                    {currentBpm !== null && (
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          getHeartRateZone(currentBpm).badgeClass
                        }`}
                      >
                        {getHeartRateZone(currentBpm).label}
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-semibold tabular-nums text-rose-200/90">
                    Avg {exerciseAvgBpm ?? '—'} · Peak {exercisePeakBpm ?? '—'}
                  </span>
                </button>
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
                      ? 'Great workout. Add an extra exercise or refresh to reload the sample mock queue.'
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
                      <span>{isMockMode ? 'Reload Mock Queue' : 'Refresh Queue'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                queue.map((item) => (
                  <QueueCard
                    key={`${item.id}-${item.row ?? 'x'}`}
                    item={item}
                    hapticsEnabled={settings.hapticsEnabled}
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
                savedMeals={savedMeals}
                calorieTarget={settings.calorieTarget}
                proteinTarget={settings.proteinTarget}
                pendingCount={offlineNutrition.length}
                isRetrying={isRetryingOffline}
                latestWeight={latestWeight}
                todayWeightLogged={todayWeightLogged}
                todaySteps={todayStepsEntry.steps}
                stepCaloriesBurned={todayStepsEntry.caloriesBurned}
                todayActivities={todayActivities}
                hapticsEnabled={settings.hapticsEnabled}
                onOpenAddMeal={(m) => {
                  triggerHaptic(10, settings.hapticsEnabled);
                  setAddMealMode(m);
                  setShowAddMeal(true);
                }}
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
              sessionLog={sessionLog}
              calorieTarget={settings.calorieTarget}
              proteinTarget={settings.proteinTarget}
              isMockMode={isMockMode}
              isSyncing={isSyncing}
              onRefresh={handleRefresh}
              onCopyRecap={handleCopyRecap}
            />
          ) : (
            <SessionLogView
              entries={sessionLog}
              pendingCount={offlineQueue.length}
              isRetrying={isRetryingOffline}
              onRetryOffline={() => void retryOfflineQueue(false)}
              onClearSession={handleClearSession}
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
        pendingNutritionCount={offlineNutrition.length}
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
        hapticsEnabled={settings.hapticsEnabled}
        onClose={() => setShowAddSheet(false)}
        onLogExercise={(payload) => handleLogSet(payload)}
      />

      <AddMealSheet
        open={showAddMeal}
        initialMode={addMealMode}
        savedMeals={savedMeals}
        geminiApiKey={settings.geminiApiKey}
        hapticsEnabled={settings.hapticsEnabled}
        onClose={() => setShowAddMeal(false)}
        onOpenSettings={() => setShowSettings(true)}
        onLogMeal={handleLogMeal}
        onSaveMeal={handleSaveMeal}
        onSaveCustomBarcode={handleSaveCustomBarcode}
        onQuickLogSavedMeal={handleQuickLogSavedMeal}
        onDeleteSavedMeal={handleDeleteSavedMeal}
      />

      <MovementSheet
        open={showMovementSheet}
        initialSection={movementSection}
        currentWeightLb={currentWeightLb}
        todaySteps={todayStepsEntry.steps}
        todayActivities={todayActivities}
        hapticsEnabled={settings.hapticsEnabled}
        onClose={() => setShowMovementSheet(false)}
        onSaveSteps={handleSaveSteps}
        onSyncNativeSteps={() => void handleSyncNativeSteps(true)}
        onLogActivityBurn={handleLogActivityBurn}
        onDeleteActivityBurn={handleDeleteActivityBurn}
      />

      <SettingsModal
        open={showSettings}
        settings={settings}
        pendingCount={totalPendingCount}
        lastSyncAt={lastSyncAt}
        onClose={() => setShowSettings(false)}
        onSave={handleSaveSettings}
      />

      <HeartRateModal
        open={showHeartRate}
        status={hrStatus}
        deviceName={hrDeviceName}
        currentBpm={currentBpm}
        avgBpm={exerciseAvgBpm}
        peakBpm={exercisePeakBpm}
        sampleCount={hrSamples.length}
        errorMessage={hrError}
        onClose={() => setShowHeartRate(false)}
        onConnect={() => void handleConnectHeartRate()}
        onDisconnect={handleDisconnectHeartRate}
        onResetExerciseStats={handleResetExerciseHr}
      />
    </div>
  );
}

export default App;
