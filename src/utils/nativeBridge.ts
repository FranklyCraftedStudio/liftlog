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
  caloriesLeft: number;
  caloriesGoal: number;
  caloriesFood: number;
  caloriesBurn: number;
  protein: number;
  proteinGoal: number;
  steps: number;
  weight: string;
}

interface LiftLogNativePluginInterface {
  getSteps(options?: { promptPermission?: boolean }): Promise<NativeStepsResult>;
  updateWidget(payload: WidgetSyncPayload): Promise<{ ok: boolean }>;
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
