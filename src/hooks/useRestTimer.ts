import { useCallback, useEffect, useRef, useState } from 'react';
import type { RestTimerState } from '../components/RestTimerBanner';
import {
  cancelNativeRestNotification,
  consumePendingNativeActions,
  isNativeAndroidApp,
  scheduleNativeRestNotification,
  subscribeNativeRestActions,
} from '../utils/nativeBridge';

const INITIAL_TIMER: RestTimerState = {
  active: false,
  totalSeconds: 90,
  endTime: null,
  remainingMs: 0,
  paused: false,
  completed: false,
  exerciseName: undefined,
};

export function useRestTimer(options: {
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  onSaveExerciseRestPref?: (exerciseName: string, seconds: number) => void;
}) {
  const { soundEnabled, hapticsEnabled, onSaveExerciseRestPref } = options;
  const [restTimer, setRestTimer] = useState<RestTimerState>(INITIAL_TIMER);

  // Sync native Android ongoing countdown & exact alarm notification
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    if (restTimer.active && !restTimer.paused && !restTimer.completed && restTimer.endTime) {
      void scheduleNativeRestNotification(
        restTimer.endTime,
        soundEnabled,
        hapticsEnabled,
        restTimer.exerciseName
      );
    } else {
      void cancelNativeRestNotification();
    }
  }, [
    restTimer.active,
    restTimer.paused,
    restTimer.completed,
    restTimer.endTime,
    restTimer.exerciseName,
    soundEnabled,
    hapticsEnabled,
  ]);

  // Listen for lock-screen notification "+30s" or "Skip" actions
  useEffect(() => {
    if (!isNativeAndroidApp()) return;

    const applyPendingActions = async () => {
      const pending = await consumePendingNativeActions();
      if (!pending) return;
      if (pending.restSkipped) {
        setRestTimer(INITIAL_TIMER);
      } else if (typeof pending.restEndTimeMs === 'number' && pending.restEndTimeMs > Date.now()) {
        const nextEnd = pending.restEndTimeMs;
        setRestTimer((prev) => {
          if (!prev.active) return prev;
          const nextRem = Math.max(0, nextEnd - Date.now());
          return {
            ...prev,
            paused: false,
            completed: false,
            endTime: nextEnd,
            remainingMs: nextRem,
            totalSeconds: Math.max(prev.totalSeconds, Math.ceil(nextRem / 1000)),
          };
        });
      }
    };

    const unsub = subscribeNativeRestActions((ev) => {
      if (ev.action === 'skip') {
        setRestTimer(INITIAL_TIMER);
      } else if (ev.action === 'add30s' && ev.endTimeMs) {
        const nextEnd = ev.endTimeMs;
        setRestTimer((prev) => {
          if (!prev.active) return prev;
          const nextRem = Math.max(0, nextEnd - Date.now());
          return {
            ...prev,
            paused: false,
            completed: false,
            endTime: nextEnd,
            remainingMs: nextRem,
            totalSeconds: Math.max(prev.totalSeconds, Math.ceil(nextRem / 1000)),
          };
        });
      }
    });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void applyPendingActions();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const lastExerciseNameRef = useRef<string | undefined>(undefined);

  const startRestTimer = useCallback(
    (seconds: number, exerciseName?: string, rememberForExercise = false) => {
      const safeSec = Math.max(10, Math.round(seconds));
      const ms = safeSec * 1000;
      const effectiveExercise = exerciseName ?? lastExerciseNameRef.current;
      lastExerciseNameRef.current = effectiveExercise;
      if (rememberForExercise && effectiveExercise && onSaveExerciseRestPref) {
        onSaveExerciseRestPref(effectiveExercise, safeSec);
      }
      setRestTimer({
        active: true,
        totalSeconds: safeSec,
        endTime: Date.now() + ms,
        remainingMs: ms,
        paused: false,
        completed: false,
        exerciseName: effectiveExercise,
      });
    },
    [onSaveExerciseRestPref]
  );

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

  const handleAdjustTimerSeconds = useCallback((deltaSeconds: number) => {
    const deltaMs = deltaSeconds * 1000;
    setRestTimer((prev) => {
      if (!prev.active) return prev;
      if (prev.completed) {
        if (deltaMs <= 0) return INITIAL_TIMER;
        return {
          ...prev,
          active: true,
          totalSeconds: deltaSeconds,
          endTime: Date.now() + deltaMs,
          remainingMs: deltaMs,
          paused: false,
          completed: false,
        };
      }
      if (prev.paused) {
        const nextMs = Math.max(0, prev.remainingMs + deltaMs);
        if (nextMs <= 0) {
          return { ...prev, paused: false, completed: true, endTime: null, remainingMs: 0 };
        }
        return {
          ...prev,
          totalSeconds: Math.max(prev.totalSeconds, Math.ceil(nextMs / 1000)),
          remainingMs: nextMs,
        };
      }
      const left = Math.max(0, (prev.endTime ?? Date.now()) - Date.now());
      const nextMs = Math.max(0, left + deltaMs);
      if (nextMs <= 0) {
        return { ...prev, paused: false, completed: true, endTime: null, remainingMs: 0 };
      }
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

  return {
    restTimer,
    startRestTimer,
    handleTogglePauseTimer,
    handleAdjustTimerSeconds,
    handleSkipTimer,
    handleCompleteTimer,
  };
}
