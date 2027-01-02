import { useCallback } from 'react';
import { getTodayISO } from '../config';
import type {
  ActivityBurnEntry,
  AppSettings,
  BarcodeProduct,
  ExercisePreference,
  LiftLogBackupData,
  MedicationLogEntry,
  NutritionLogEntry,
  SavedMeal,
  SessionLogEntry,
  StepsLogEntry,
  ToastMessage,
  WeightLogEntry,
  WorkoutTemplate,
} from '../types';
import { exportNativeBackupJson, isNativeAndroidApp } from '../utils/nativeBridge';
import {
  loadActivityBurnLog,
  loadExercisePrefs,
  loadMedicationLog,
  loadNutritionLog,
  loadSessionLog,
  loadStepsLog,
  loadWaterByDate,
  loadWeightLog,
  loadWorkoutTemplates,
  saveSettings,
} from '../utils/storage';

interface UseBackupOptions {
  settings: AppSettings;
  savedMeals: SavedMeal[];
  customBarcodes: Record<string, BarcodeProduct>;
  nutritionLog: NutritionLogEntry[];
  sessionLog: SessionLogEntry[];
  weightLog: WeightLogEntry[];
  stepsByDate: Record<string, StepsLogEntry>;
  activityBurnLog: ActivityBurnEntry[];
  workoutTemplates: WorkoutTemplate[];
  exercisePrefs: Record<string, ExercisePreference>;
  medicationLog: MedicationLogEntry[];
  waterByDate: Record<string, number>;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  setSavedMeals: React.Dispatch<React.SetStateAction<SavedMeal[]>>;
  setCustomBarcodes: React.Dispatch<React.SetStateAction<Record<string, BarcodeProduct>>>;
  setNutritionLog: React.Dispatch<React.SetStateAction<NutritionLogEntry[]>>;
  setSessionLog: React.Dispatch<React.SetStateAction<SessionLogEntry[]>>;
  setWeightLog: React.Dispatch<React.SetStateAction<WeightLogEntry[]>>;
  setStepsByDate: React.Dispatch<React.SetStateAction<Record<string, StepsLogEntry>>>;
  setActivityBurnLog: React.Dispatch<React.SetStateAction<ActivityBurnEntry[]>>;
  setWorkoutTemplates: React.Dispatch<React.SetStateAction<WorkoutTemplate[]>>;
  setExercisePrefs: React.Dispatch<React.SetStateAction<Record<string, ExercisePreference>>>;
  setMedicationLog: React.Dispatch<React.SetStateAction<MedicationLogEntry[]>>;
  setWaterByDate: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  pushLibraryToCloud: (
    nextMeals: SavedMeal[],
    nextBarcodes: Record<string, BarcodeProduct>,
    targetsOverride?: { calorieTarget: number; proteinTarget: number }
  ) => void;
  promoteLocalLogsForCloudSync: () => number;
  retryOfflineQueue: (silent?: boolean) => Promise<void>;
  showToast: (message: string, variant?: ToastMessage['variant']) => void;
}

export function useBackup(opts: UseBackupOptions) {
  const {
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
  } = opts;

  const handleExportBackup = useCallback(async () => {
    const backup: LiftLogBackupData = {
      version: 4,
      exportedAt: new Date().toISOString(),
      savedMeals,
      customBarcodes,
      calorieTarget: settings.calorieTarget,
      proteinTarget: settings.proteinTarget,
      defaultBodyWeightLb: settings.defaultBodyWeightLb,
      defaultRestSeconds: settings.defaultRestSeconds,
      soundEnabled: settings.soundEnabled,
      hapticsEnabled: settings.hapticsEnabled,
      showMedicationTracking: settings.showMedicationTracking,
      waterTargetOz: settings.waterTargetOz,
      fiberTargetG: settings.fiberTargetG,
      sodiumLimitMg: settings.sodiumLimitMg,
      nutritionLog,
      sessionLog,
      weightLog,
      stepsByDate,
      activityBurnLog,
      workoutTemplates,
      exercisePrefs,
      medicationLog,
      waterByDate,
    };

    const filename = `liftlog-backup-${getTodayISO()}.json`;
    const serialized = JSON.stringify(backup, null, 2);

    // 1. Native Android APK Share / Save-to-Files bridge (reliable inside Android WebView)
    if (isNativeAndroidApp()) {
      const exportedNatively = await exportNativeBackupJson(filename, serialized);
      if (exportedNatively) {
        showToast('Choose where to save or share your LiftLog backup', 'success');
        return;
      }
    }

    // 2. Web Share Level 2 File Share fallback for mobile PWAs
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
        const shareFile = new File([serialized], filename, { type: 'application/json' });
        if (navigator.canShare({ files: [shareFile] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
          await navigator.share({
            title: 'LiftLog Backup',
            files: [shareFile],
          });
          showToast('Exported LiftLog backup', 'success');
          return;
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
    }

    // 3. Standard browser download
    const blob = new Blob([serialized], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Downloaded full LiftLog backup', 'success');
  }, [
    activityBurnLog,
    customBarcodes,
    exercisePrefs,
    medicationLog,
    nutritionLog,
    savedMeals,
    sessionLog,
    settings,
    showToast,
    stepsByDate,
    waterByDate,
    weightLog,
    workoutTemplates,
  ]);

  const handleImportBackup = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result)) as Partial<LiftLogBackupData>;
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Invalid backup file format');
          }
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

          const hasCloudUrl = settings.apiUrl.trim() !== '';
          const importedStatus = 'mock' as const;
          let importedLogsCount = 0;

          // Compute deduplicated additions deterministically outside React updaters
          const existingMeals = loadNutritionLog();
          if (Array.isArray(parsed.nutritionLog) && parsed.nutritionLog.length > 0) {
            const seenMealIds = new Set(existingMeals.map((e) => e.localId));
            const mealAdditions = parsed.nutritionLog
              .filter((e) => e?.localId && !seenMealIds.has(e.localId))
              .map((e) => ({ ...e, status: hasCloudUrl ? importedStatus : e.status }));
            if (mealAdditions.length > 0) {
              importedLogsCount += mealAdditions.length;
              setNutritionLog([...existingMeals, ...mealAdditions]);
            }
          }

          const existingSessions = loadSessionLog();
          if (Array.isArray(parsed.sessionLog) && parsed.sessionLog.length > 0) {
            const seenLiftIds = new Set(existingSessions.map((e) => e.localId));
            const liftAdditions = parsed.sessionLog
              .filter((e) => e?.localId && !seenLiftIds.has(e.localId))
              .map((e) => ({ ...e, status: hasCloudUrl ? importedStatus : e.status }));
            if (liftAdditions.length > 0) {
              importedLogsCount += liftAdditions.length;
              setSessionLog([...existingSessions, ...liftAdditions]);
            }
          }

          const existingWeights = loadWeightLog();
          if (Array.isArray(parsed.weightLog) && parsed.weightLog.length > 0) {
            const seenDates = new Set(existingWeights.map((w) => w.date));
            const wtAdditions = parsed.weightLog
              .filter((w) => w?.date && !seenDates.has(w.date))
              .map((w) => ({ ...w, status: hasCloudUrl ? importedStatus : w.status }));
            if (wtAdditions.length > 0) {
              importedLogsCount += wtAdditions.length;
              setWeightLog(
                [...existingWeights, ...wtAdditions].sort((a, b) => b.date.localeCompare(a.date))
              );
            }
          }

          const existingSteps = loadStepsLog();
          if (parsed.stepsByDate && typeof parsed.stepsByDate === 'object') {
            const nextSteps = { ...existingSteps };
            let stepsAdded = 0;
            for (const [dateKey, st] of Object.entries(parsed.stepsByDate)) {
              if (st && (!nextSteps[dateKey] || st.steps > nextSteps[dateKey].steps)) {
                nextSteps[dateKey] = {
                  ...st,
                  status: hasCloudUrl ? importedStatus : st.status,
                };
                stepsAdded += 1;
              }
            }
            if (stepsAdded > 0) {
              importedLogsCount += stepsAdded;
              setStepsByDate(nextSteps);
            }
          }

          const existingBurns = loadActivityBurnLog();
          if (Array.isArray(parsed.activityBurnLog) && parsed.activityBurnLog.length > 0) {
            const seenBurnIds = new Set(existingBurns.map((a) => a.localId));
            const burnAdditions = parsed.activityBurnLog
              .filter((a) => a?.localId && !seenBurnIds.has(a.localId))
              .map((a) => ({ ...a, status: hasCloudUrl ? importedStatus : a.status }));
            if (burnAdditions.length > 0) {
              importedLogsCount += burnAdditions.length;
              setActivityBurnLog([...existingBurns, ...burnAdditions]);
            }
          }

          if (Array.isArray(parsed.workoutTemplates) && parsed.workoutTemplates.length > 0) {
            const curTemplates = loadWorkoutTemplates();
            const seenNames = new Set(curTemplates.map((t) => t.name.trim().toLowerCase()));
            const addedTemplates = parsed.workoutTemplates.filter(
              (t) => t?.name && !t.isBuiltIn && !seenNames.has(t.name.trim().toLowerCase())
            );
            if (addedTemplates.length > 0) {
              setWorkoutTemplates([...curTemplates, ...addedTemplates]);
            }
          }

          if (parsed.exercisePrefs && typeof parsed.exercisePrefs === 'object') {
            setExercisePrefs({ ...loadExercisePrefs(), ...parsed.exercisePrefs });
          }

          const existingMeds = loadMedicationLog();
          if (Array.isArray(parsed.medicationLog) && parsed.medicationLog.length > 0) {
            const seenMedIds = new Set(existingMeds.map((m) => m.localId));
            const medAdditions = parsed.medicationLog
              .filter((m) => m?.localId && m?.payload?.date && !seenMedIds.has(m.localId))
              .map((m) => ({ ...m, status: hasCloudUrl ? importedStatus : m.status }));
            if (medAdditions.length > 0) {
              importedLogsCount += medAdditions.length;
              setMedicationLog([...existingMeds, ...medAdditions]);
            }
          }

          if (parsed.waterByDate && typeof parsed.waterByDate === 'object') {
            const nextWater = { ...loadWaterByDate() };
            let waterAdded = 0;
            for (const [dateKey, oz] of Object.entries(parsed.waterByDate)) {
              if (typeof oz === 'number' && oz > 0 && oz > (nextWater[dateKey] ?? 0)) {
                nextWater[dateKey] = Math.round(oz * 10) / 10;
                waterAdded += 1;
              }
            }
            if (waterAdded > 0) {
              importedLogsCount += waterAdded;
              setWaterByDate(nextWater);
            }
          }

          const nextTargets =
            typeof parsed.calorieTarget === 'number' ||
            typeof parsed.proteinTarget === 'number' ||
            typeof parsed.defaultBodyWeightLb === 'number' ||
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
              defaultBodyWeightLb:
                typeof parsed.defaultBodyWeightLb === 'number' &&
                parsed.defaultBodyWeightLb > 60 &&
                parsed.defaultBodyWeightLb < 500
                  ? parsed.defaultBodyWeightLb
                  : settings.defaultBodyWeightLb,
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
              showMedicationTracking:
                typeof parsed.showMedicationTracking === 'boolean'
                  ? parsed.showMedicationTracking
                  : settings.showMedicationTracking,
              waterTargetOz:
                typeof parsed.waterTargetOz === 'number' && parsed.waterTargetOz >= 16
                  ? Math.round(parsed.waterTargetOz)
                  : settings.waterTargetOz,
              fiberTargetG:
                typeof parsed.fiberTargetG === 'number' && parsed.fiberTargetG >= 5
                  ? Math.round(parsed.fiberTargetG)
                  : settings.fiberTargetG,
              sodiumLimitMg:
                typeof parsed.sodiumLimitMg === 'number' && parsed.sodiumLimitMg >= 500
                  ? Math.round(parsed.sodiumLimitMg)
                  : settings.sodiumLimitMg,
            };
            setSettings(nextSettings);
            saveSettings(nextSettings);
          }

          pushLibraryToCloud(mergedMeals, nextBarcodes, nextTargets);

          // If connected to Google Sheets, queue newly imported entries for cloud sync
          if (hasCloudUrl && importedLogsCount > 0) {
            window.setTimeout(() => {
              const promoted = promoteLocalLogsForCloudSync();
              if (promoted > 0) {
                void retryOfflineQueue(true);
              }
            }, 60);
          }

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
    [
      customBarcodes,
      promoteLocalLogsForCloudSync,
      pushLibraryToCloud,
      retryOfflineQueue,
      savedMeals,
      setActivityBurnLog,
      setCustomBarcodes,
      setExercisePrefs,
      setMedicationLog,
      setNutritionLog,
      setSavedMeals,
      setSessionLog,
      setSettings,
      setStepsByDate,
      setWaterByDate,
      setWeightLog,
      setWorkoutTemplates,
      settings,
      showToast,
    ]
  );

  return { handleExportBackup, handleImportBackup };
}
