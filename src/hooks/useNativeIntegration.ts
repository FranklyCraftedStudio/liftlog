import { useCallback, useEffect, useRef, useState } from 'react';
import { calculateStepCalories, getTodayISO } from '../config';
import type {
  ActivityBurnEntry,
  AppSettings,
  DailyNutritionStat,
  NutritionLogEntry,
  StepsLogEntry,
  ToastMessage,
  WeeklyStatsData,
  WeightLogEntry,
} from '../types';
import {
  connectNativeSamsungHealth,
  consumePendingNativeActions,
  getNativeHealthStatus,
  isNativeAndroidApp,
  readNativePhoneSteps,
  readNativeStepsHistory,
  subscribeNativeStepUpdates,
  subscribeWidgetQuickActions,
  syncAndroidHomeWidget,
  type HealthStatusResult,
} from '../utils/nativeBridge';

interface UseNativeIntegrationOptions {
  settings: AppSettings;
  todayIso: string;
  setTodayIso: React.Dispatch<React.SetStateAction<string>>;
  setSelectedNutritionDate: React.Dispatch<React.SetStateAction<string>>;
  nutritionLog: NutritionLogEntry[];
  todaySheetSummary: DailyNutritionStat | null;
  todayActivities: ActivityBurnEntry[];
  todayStepsEntry: { steps: number; caloriesBurned: number };
  stepsByDate: Record<string, StepsLogEntry>;
  weeklyStats: WeeklyStatsData | null;
  latestWeight: WeightLogEntry | null;
  currentWeightLb: number;
  handleSaveSteps: (
    steps: number,
    caloriesBurned: number,
    options?: {
      dateOverride?: string;
      source?: 'manual' | 'health_sync';
      silent?: boolean;
      skipCloudPost?: boolean;
    }
  ) => void;
  onWidgetQuickAction: (action: string) => void;
  showToast: (message: string, variant?: ToastMessage['variant']) => void;
}

export function useNativeIntegration(opts: UseNativeIntegrationOptions) {
  const {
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
    onWidgetQuickAction,
    showToast,
  } = opts;

  const [healthStatus, setHealthStatus] = useState<HealthStatusResult | null>(null);
  const [nativeStepSource, setNativeStepSource] = useState<string | null>(null);

  const todayIsoRef = useRef<string>(todayIso);
  const stepsByDateRef = useRef<Record<string, StepsLogEntry>>(stepsByDate);
  const weeklyStatsRef = useRef<WeeklyStatsData | null>(weeklyStats);
  const currentWeightLbRef = useRef<number>(currentWeightLb);
  const lastCloudSyncedStepsRef = useRef<{ date: string; steps: number }>({
    date: '',
    steps: 0,
  });
  const stepCloudSyncTimerRef = useRef<number | null>(null);
  const onWidgetActionRef = useRef(onWidgetQuickAction);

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

  useEffect(() => {
    onWidgetActionRef.current = onWidgetQuickAction;
  }, [onWidgetQuickAction]);

  const clearPendingStepSyncTimer = useCallback((date: string, steps: number) => {
    if (stepCloudSyncTimerRef.current) {
      window.clearTimeout(stepCloudSyncTimerRef.current);
      stepCloudSyncTimerRef.current = null;
    }
    lastCloudSyncedStepsRef.current = { date, steps };
  }, []);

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

        if (
          res.steps > currentSteps ||
          announce ||
          (!isToday && isAuthoritativeHealth && res.steps > 0)
        ) {
          const nextSteps =
            isAuthoritativeHealth && !isToday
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

  // Handle URL ?action=... and Android Home Screen Widget quick actions
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const urlAction = params.get('action');
      if (urlAction) {
        onWidgetActionRef.current(urlAction);
        const cleanUrl = `${window.location.pathname}${window.location.hash}`;
        try {
          window.history.replaceState(window.history.state, '', cleanUrl);
        } catch {
          // Ignore history replace errors
        }
      }
    }

    if (!isNativeAndroidApp()) return;

    void consumePendingNativeActions().then((pending) => {
      if (pending?.widgetAction) {
        onWidgetActionRef.current(pending.widgetAction);
      }
    });

    const unsubWidget = subscribeWidgetQuickActions((ev) => {
      if (ev.action) {
        onWidgetActionRef.current(ev.action);
      }
    });

    return () => {
      unsubWidget();
    };
  }, []);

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
          void consumePendingNativeActions().then((pending) => {
            if (pending?.widgetAction) {
              onWidgetActionRef.current(pending.widgetAction);
            }
          });
        }
      } else if (document.visibilityState === 'hidden' && isNativeAndroidApp()) {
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
  }, [handleSaveSteps, handleSyncNativeSteps, setSelectedNutritionDate, setTodayIso]);

  const handleSaveStepsRef = useRef(handleSaveSteps);
  handleSaveStepsRef.current = handleSaveSteps;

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
        handleSaveStepsRef.current(res.steps, burn, {
          dateOverride: nowToday,
          source: 'health_sync',
          silent: true,
        });
      } else {
        handleSaveStepsRef.current(res.steps, burn, {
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
          handleSaveStepsRef.current(capturedSteps, capturedBurn, {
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

  // Push live daily totals (with Sheet summary fallback & rounded protein) to the Android Home Screen Widget
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    const todayEntries = nutritionLog.filter((e) => e.payload.date === todayIso);
    const useSheetFallback =
      todayEntries.length === 0 && Boolean(todaySheetSummary && todaySheetSummary.meals > 0);

    const foodCals = useSheetFallback && todaySheetSummary
      ? Math.round(todaySheetSummary.calories)
      : Math.round(todayEntries.reduce((s, e) => s + e.payload.calories, 0));

    const foodPro = useSheetFallback && todaySheetSummary
      ? Math.round(todaySheetSummary.protein)
      : Math.round(todayEntries.reduce((s, e) => s + e.payload.protein, 0));

    const workoutBurn = Math.round(
      todayActivities.reduce((s, a) => s + a.payload.caloriesBurned, 0)
    );
    const totalBurn = Math.round(todayStepsEntry.caloriesBurned + workoutBurn);
    const calLeft = settings.calorieTarget - foodCals;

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
    todaySheetSummary,
    todayIso,
    todayActivities,
    todayStepsEntry,
    settings.calorieTarget,
    settings.proteinTarget,
    latestWeight,
    currentWeightLb,
  ]);

  return {
    healthStatus,
    nativeStepSource,
    handleSyncNativeSteps,
    handleConnectSamsungHealth,
    clearPendingStepSyncTimer,
  };
}
