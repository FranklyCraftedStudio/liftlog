import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NativeStepsResult {
  available: boolean;
  permissionDenied?: boolean;
  needsHealthConnect?: boolean;
  healthConnectGranted?: boolean;
  healthConnectZero?: boolean;
  samsungHealthInstalled?: boolean;
  steps: number;
  rawBootSteps?: number;
  date?: string;
  source?: string;
  error?: string;
}

export interface HealthStatusResult {
  supported: boolean;
  healthPermissionGranted: boolean;
  samsungHealthInstalled: boolean;
  activityPermissionGranted: boolean;
}

export interface ConnectHealthResult {
  ok: boolean;
  granted: boolean;
  openedSettings?: boolean;
  steps?: number;
  date?: string;
  source?: string;
  reason?: string;
  samsungHealthInstalled?: boolean;
  error?: string;
}

export interface HealthHistoryDay {
  date: string;
  steps: number;
  source: string;
  available: boolean;
}

export interface WidgetSyncPayload {
  date: string;
  caloriesLeft: number;
  caloriesGoal: number;
  caloriesFood: number;
  caloriesBurn: number;
  workoutBurn: number;
  protein: number;
  proteinGoal: number;
  steps: number;
  weightLb: number;
  weight: string;
}

interface LiftLogNativePluginInterface {
  getHealthStatus(): Promise<HealthStatusResult>;
  connectSamsungHealth(): Promise<ConnectHealthResult>;
  openHealthConnectSettings(): Promise<{ ok: boolean }>;
  openSamsungHealth(): Promise<{ ok: boolean }>;
  getStepsHistory(options?: { days?: number }): Promise<{
    available: boolean;
    days: HealthHistoryDay[];
  }>;
  getSteps(options?: {
    promptPermission?: boolean;
    date?: string;
  }): Promise<NativeStepsResult>;
  updateWidget(payload: WidgetSyncPayload): Promise<{ ok: boolean }>;
  scheduleRestNotification(payload: {
    endTimeMs: number;
    soundEnabled: boolean;
    hapticsEnabled: boolean;
  }): Promise<{ ok: boolean }>;
  cancelRestNotification(): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'stepsUpdated',
    listenerFunc: (data: NativeStepsResult) => void
  ): Promise<PluginListenerHandle>;
}

const LiftLogNative = registerPlugin<LiftLogNativePluginInterface>('LiftLogNative');

export function isNativeAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function getNativeHealthStatus(): Promise<HealthStatusResult | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    return await LiftLogNative.getHealthStatus();
  } catch {
    return null;
  }
}

export async function connectNativeSamsungHealth(): Promise<ConnectHealthResult | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    return await LiftLogNative.connectSamsungHealth();
  } catch {
    return null;
  }
}

export async function openNativeHealthConnectSettings(): Promise<boolean> {
  if (!isNativeAndroidApp()) return false;
  try {
    const res = await LiftLogNative.openHealthConnectSettings();
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function openNativeSamsungHealth(): Promise<boolean> {
  if (!isNativeAndroidApp()) return false;
  try {
    const res = await LiftLogNative.openSamsungHealth();
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function readNativeStepsHistory(days = 7): Promise<HealthHistoryDay[]> {
  if (!isNativeAndroidApp()) return [];
  try {
    const res = await LiftLogNative.getStepsHistory({ days });
    return Array.isArray(res?.days) ? res.days : [];
  } catch {
    return [];
  }
}

export async function readNativePhoneSteps(
  options: boolean | { promptPermission?: boolean; date?: string } = true
): Promise<NativeStepsResult | null> {
  if (!isNativeAndroidApp()) return null;
  const payload =
    typeof options === 'boolean' ? { promptPermission: options } : options;
  try {
    return await LiftLogNative.getSteps(payload);
  } catch {
    return null;
  }
}

export function subscribeNativeStepUpdates(
  onUpdate: (res: NativeStepsResult) => void
): () => void {
  if (!isNativeAndroidApp()) {
    return () => {};
  }

  let disposed = false;
  let handle: PluginListenerHandle | null = null;

  void LiftLogNative.addListener('stepsUpdated', (data) => {
    if (!disposed) {
      onUpdate(data);
    }
  })
    .then((listener) => {
      if (disposed) {
        void listener.remove();
      } else {
        handle = listener;
      }
    })
    .catch(() => {
      // Ignore listener registration errors on unsupported runtimes
    });

  return () => {
    disposed = true;
    if (handle) {
      const toRemove = handle;
      handle = null;
      void toRemove.remove().catch(() => {});
    }
  };
}

export async function syncAndroidHomeWidget(payload: WidgetSyncPayload): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await LiftLogNative.updateWidget(payload);
  } catch {
    // Ignore widget update failures outside Android
  }
}

export async function scheduleNativeRestNotification(
  endTimeMs: number,
  soundEnabled: boolean,
  hapticsEnabled: boolean
): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await LiftLogNative.scheduleRestNotification({
      endTimeMs,
      soundEnabled,
      hapticsEnabled,
    });
  } catch {
    // Ignore notification scheduling failures outside Android
  }
}

export async function cancelNativeRestNotification(): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await LiftLogNative.cancelRestNotification();
  } catch {
    // Ignore notification cancellation failures outside Android
  }
}
