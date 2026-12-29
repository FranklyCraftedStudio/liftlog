import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NativeStepsResult {
  available: boolean;
  permissionDenied?: boolean;
  steps: number;
  rawBootSteps?: number;
  date?: string;
  source?: string;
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
  getSteps(options?: { promptPermission?: boolean }): Promise<NativeStepsResult>;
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

export async function readNativePhoneSteps(
  promptPermission = true
): Promise<NativeStepsResult | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    return await LiftLogNative.getSteps({ promptPermission });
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
