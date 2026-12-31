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
  backgroundPermissionGranted?: boolean;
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

export interface NativeRestActionEvent {
  action: 'add30s' | 'skip';
  endTimeMs?: number;
}

export interface NativeWidgetActionEvent {
  action: string;
}

export interface PendingNativeActionsResult {
  widgetAction?: string | null;
  restSkipped?: boolean;
  restEndTimeMs?: number;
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
    exerciseName?: string;
  }): Promise<{ ok: boolean }>;
  cancelRestNotification(): Promise<{ ok: boolean }>;
  exportBackupJson(payload: {
    filename: string;
    content: string;
  }): Promise<{ ok: boolean }>;
  consumePendingActions(): Promise<PendingNativeActionsResult>;
  addListener(
    eventName: 'stepsUpdated',
    listenerFunc: (data: NativeStepsResult) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'restTimerAction',
    listenerFunc: (data: NativeRestActionEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'widgetQuickAction',
    listenerFunc: (data: NativeWidgetActionEvent) => void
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

function subscribePluginEvent<T>(
  eventName: 'stepsUpdated' | 'restTimerAction' | 'widgetQuickAction',
  onEvent: (data: T) => void
): () => void {
  if (!isNativeAndroidApp()) {
    return () => {};
  }

  let disposed = false;
  let handle: PluginListenerHandle | null = null;

  void (
    LiftLogNative.addListener as (
      name: string,
      cb: (payload: T) => void
    ) => Promise<PluginListenerHandle>
  )(eventName, (data) => {
    if (!disposed) {
      onEvent(data);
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
      // Ignore listener registration errors on older APK runtimes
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

export function subscribeNativeStepUpdates(
  onUpdate: (res: NativeStepsResult) => void
): () => void {
  return subscribePluginEvent('stepsUpdated', onUpdate);
}

export function subscribeNativeRestActions(
  onAction: (ev: NativeRestActionEvent) => void
): () => void {
  return subscribePluginEvent('restTimerAction', onAction);
}

export function subscribeWidgetQuickActions(
  onAction: (ev: NativeWidgetActionEvent) => void
): () => void {
  return subscribePluginEvent('widgetQuickAction', onAction);
}

export async function consumePendingNativeActions(): Promise<PendingNativeActionsResult | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    return await LiftLogNative.consumePendingActions();
  } catch {
    return null;
  }
}

export async function exportNativeBackupJson(
  filename: string,
  content: string
): Promise<boolean> {
  if (!isNativeAndroidApp()) return false;
  try {
    const res = await LiftLogNative.exportBackupJson({ filename, content });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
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
  hapticsEnabled: boolean,
  exerciseName?: string
): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await LiftLogNative.scheduleRestNotification({
      endTimeMs,
      soundEnabled,
      hapticsEnabled,
      exerciseName,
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
