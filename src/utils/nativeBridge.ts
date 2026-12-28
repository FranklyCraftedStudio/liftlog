import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativeStepsResult {
  available: boolean;
  permissionDenied?: boolean;
  steps: number;
  rawBootSteps?: number;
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
  getSteps(): Promise<NativeStepsResult>;
  updateWidget(payload: WidgetSyncPayload): Promise<{ ok: boolean }>;
}

const LiftLogNative = registerPlugin<LiftLogNativePluginInterface>('LiftLogNative');

export function isNativeAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function readNativePhoneSteps(): Promise<NativeStepsResult | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    return await LiftLogNative.getSteps();
  } catch {
    return null;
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
