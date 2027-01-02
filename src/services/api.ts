import { getTodayISO, MOCK_EXERCISES } from '../config';
import type {
  ActivityBurnPayload,
  ActivityDeletePayload,
  LogSetPayload,
  LogSetResponse,
  MedicationDeletePayload,
  MedicationLogPayload,
  MiscSyncPayload,
  NutritionDeletePayload,
  NutritionLogPayload,
  NutritionUpdatePayload,
  QueueApiResponse,
  QueueItem,
  SetDeletePayload,
  SetUpdatePayload,
  StepsLogPayload,
  SyncActiveQueuePayload,
  SyncLibraryPayload,
  WeightLogPayload,
} from '../types';
import { loadSettings } from '../utils/storage';

function normalizeQueueItem(raw: Partial<QueueItem>, index: number): QueueItem {
  const num = (val: unknown, fallback: number): number => {
    const parsed = Number(val);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };

  return {
    row: typeof raw.row === 'number' ? raw.row : undefined,
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `Q-${index + 1}`,
    date: typeof raw.date === 'string' && raw.date.trim() ? raw.date.trim() : getTodayISO(),
    muscleGroup:
      typeof raw.muscleGroup === 'string' && raw.muscleGroup.trim()
        ? raw.muscleGroup.trim()
        : 'Other',
    exercise:
      typeof raw.exercise === 'string' && raw.exercise.trim()
        ? raw.exercise.trim()
        : 'Unnamed Exercise',
    sets: Math.max(1, Math.round(num(raw.sets, 3))),
    reps: Math.max(1, Math.round(num(raw.reps, 10))),
    weight: num(raw.weight, 0),
    notes: typeof raw.notes === 'string' ? raw.notes : '',
  };
}

function appendSecretQueryParam(url: string, apiSecret?: string): string {
  const token = (apiSecret ?? loadSettings().apiSecret ?? '').trim();
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

const postFetchUnsupportedUrls = new Set<string>();

/**
 * Preferred read transport: POST `{ action: 'fetch', token }` with text/plain body.
 * Keeps the API secret out of URLs/logs/history and works even when the deployment is
 * locked down. Falls back to legacy GET `?token=` for older Code.gs deployments.
 */
async function fetchSyncData(
  trimmedUrl: string,
  token: string,
  signal: AbortSignal,
  forceGet = false
): Promise<Partial<QueueApiResponse> & { ok?: boolean; error?: string }> {
  const validate = (data: Partial<QueueApiResponse> & { ok?: boolean; error?: string }) => {
    if (data.ok === false && data.error) {
      throw new Error(data.error);
    }
    return data;
  };

  if (!forceGet && !postFetchUnsupportedUrls.has(trimmedUrl)) {
    try {
      const body = token ? { action: 'fetch', token } : { action: 'fetch' };
      const res = await fetch(trimmedUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow',
        signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} while fetching queue`);
      }
      const data = (await res.json()) as Partial<QueueApiResponse> & {
        ok?: boolean;
        error?: string;
      };
      if (data && data.ok === false && typeof data.error === 'string' && /unauthorized/i.test(data.error)) {
        throw new Error(data.error);
      }
      // Older Code.gs deployments reply `{ ok:false, error:'Missing required field: exercise' }`
      const looksLikeSyncPayload =
        Array.isArray(data?.queue) ||
        Array.isArray(data?.exercises) ||
        typeof data?.schemaVersion === 'number';
      if (looksLikeSyncPayload) return validate(data);
      const isLegacyPostUnsupported =
        data &&
        data.ok === false &&
        typeof data.error === 'string' &&
        /Missing required field: exercise/i.test(data.error);
      if (isLegacyPostUnsupported) {
        postFetchUnsupportedUrls.add(trimmedUrl);
      } else {
        throw new Error(data?.error || 'Unexpected response from Apps Script');
      }
    } catch (err) {
      if (signal.aborted) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/unauthorized/i.test(msg)) throw err;
      // Avoid leaking apiSecret in GET query strings on transient network/5xx errors
      if (token && !postFetchUnsupportedUrls.has(trimmedUrl)) throw err;
      // Legacy deployment without POST action:'fetch' -> fall back to GET below
    }
  }

  const requestUrl = appendSecretQueryParam(trimmedUrl, token);
  const res = await fetch(requestUrl, {
    method: 'GET',
    redirect: 'follow',
    signal,
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} while fetching queue`);
  }

  const data = (await res.json()) as Partial<QueueApiResponse> & {
    ok?: boolean;
    error?: string;
  };
  return validate(data);
}

export async function fetchQueueAndExercises(
  apiUrl: string,
  options?: { apiSecret?: string; forceGet?: boolean }
): Promise<QueueApiResponse> {
  const trimmed = apiUrl.trim();
  if (!trimmed) {
    return {
      queue: [],
      exercises: [...MOCK_EXERCISES],
      stats: undefined,
    };
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 35000);

  try {
    const token = (options?.apiSecret ?? loadSettings().apiSecret ?? '').trim();
    const data = await fetchSyncData(trimmed, token, controller.signal, options?.forceGet);

    const rawQueue = Array.isArray(data.queue)
      ? data.queue.map((item, idx) => normalizeQueueItem(item, idx))
      : [];
    const seenQueueIds = new Set<string>();
    const queue = rawQueue.map((item, idx) => {
      let uniqueId = item.id;
      if (seenQueueIds.has(uniqueId)) {
        uniqueId = `${item.id}-r${item.row ?? idx + 2}`;
      }
      seenQueueIds.add(uniqueId);
      return uniqueId === item.id ? item : { ...item, id: uniqueId };
    });

    const rawExercises = Array.isArray(data.exercises)
      ? data.exercises.filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
      : [];

    const mergedSet = new Set<string>(rawExercises.map((e) => e.trim()));
    for (const q of queue) {
      mergedSet.add(q.exercise);
    }

    const rawTargets = data.targets as
      | { calorieTarget?: unknown; proteinTarget?: unknown }
      | undefined;
    const targets =
      rawTargets &&
      typeof rawTargets === 'object' &&
      Number.isFinite(Number(rawTargets.calorieTarget)) &&
      Number(rawTargets.calorieTarget) >= 500 &&
      Number.isFinite(Number(rawTargets.proteinTarget)) &&
      Number(rawTargets.proteinTarget) >= 20
        ? {
            calorieTarget: Math.round(Number(rawTargets.calorieTarget)),
            proteinTarget: Math.round(Number(rawTargets.proteinTarget)),
          }
        : undefined;

    return {
      schemaVersion: typeof data.schemaVersion === 'number' ? data.schemaVersion : 1,
      queue,
      exercises: Array.from(mergedSet),
      stats: data.stats && typeof data.stats === 'object' ? data.stats : undefined,
      savedMeals: Array.isArray(data.savedMeals) ? data.savedMeals : undefined,
      customBarcodes:
        data.customBarcodes && typeof data.customBarcodes === 'object'
          ? data.customBarcodes
          : undefined,
      targets,
      history: data.history && typeof data.history === 'object' ? data.history : undefined,
      medications: Array.isArray(data.medications) ? data.medications : undefined,
    };
  } finally {
    window.clearTimeout(timeout);
  }
}

async function postAppsScriptJson(
  apiUrl: string,
  bodyObj: object,
  actionLabel: string,
  apiSecret?: string
): Promise<LogSetResponse> {
  const trimmed = apiUrl.trim();
  if (!trimmed) {
    await new Promise((r) => setTimeout(r, 120));
    return { ok: true, tab: 'Mock Mode', row: 0 };
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 25000);
  const token = (apiSecret ?? loadSettings().apiSecret ?? '').trim();
  const payloadWithAuth = token ? { ...bodyObj, token } : bodyObj;

  try {
    // CRITICAL: text/plain;charset=utf-8 avoids CORS preflight with Google Apps Script Web Apps
    const res = await fetch(trimmed, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payloadWithAuth),
      redirect: 'follow',
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} while ${actionLabel}`);
    }

    const data = (await res.json()) as LogSetResponse;
    if (!data || data.ok !== true) {
      throw new Error(data?.error || 'Apps Script returned an unsuccessful response');
    }
    return data;
  } finally {
    window.clearTimeout(timeout);
  }
}

export function postLoggedSet(
  apiUrl: string,
  payload: LogSetPayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'logging set');
}

export function postNutritionLog(
  apiUrl: string,
  payload: NutritionLogPayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'logging meal');
}

export function postWeightLog(
  apiUrl: string,
  payload: WeightLogPayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'logging weight');
}

export function postStepsLog(
  apiUrl: string,
  payload: StepsLogPayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'logging steps');
}

export function postActivityBurn(
  apiUrl: string,
  payload: ActivityBurnPayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'logging workout burn');
}

export function postMedicationLog(
  apiUrl: string,
  payload: MedicationLogPayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'logging medication dose');
}

export function postMedicationDelete(
  apiUrl: string,
  payload: MedicationDeletePayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'deleting medication dose');
}

export function postNutritionUpdate(
  apiUrl: string,
  payload: NutritionUpdatePayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'updating meal');
}

export function postNutritionDelete(
  apiUrl: string,
  payload: NutritionDeletePayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'deleting meal');
}

export function postActivityDelete(
  apiUrl: string,
  payload: ActivityDeletePayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'deleting workout burn');
}

export function postSetUpdate(
  apiUrl: string,
  payload: SetUpdatePayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'updating workout set');
}

export function postSetDelete(
  apiUrl: string,
  payload: SetDeletePayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'deleting workout set');
}

export function postSyncLibrary(
  apiUrl: string,
  payload: SyncLibraryPayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'syncing saved meals and barcodes');
}

export function postSyncActiveQueue(
  apiUrl: string,
  payload: SyncActiveQueuePayload
): Promise<LogSetResponse> {
  return postAppsScriptJson(apiUrl, payload, 'syncing active workout queue');
}

export function postMiscSyncPayload(
  apiUrl: string,
  payload: MiscSyncPayload
): Promise<LogSetResponse> {
  switch (payload.type) {
    case 'weight':
      return postWeightLog(apiUrl, payload);
    case 'steps':
      return postStepsLog(apiUrl, payload);
    case 'activity':
      return postActivityBurn(apiUrl, payload);
    case 'medication':
      return postMedicationLog(apiUrl, payload);
    case 'delete_medication':
      return postMedicationDelete(apiUrl, payload);
    case 'update_nutrition':
      return postNutritionUpdate(apiUrl, payload);
    case 'delete_nutrition':
      return postNutritionDelete(apiUrl, payload);
    case 'delete_activity':
      return postActivityDelete(apiUrl, payload);
    case 'update_set':
      return postSetUpdate(apiUrl, payload);
    case 'delete_set':
      return postSetDelete(apiUrl, payload);
    case 'sync_library':
      return postSyncLibrary(apiUrl, payload);
    case 'sync_queue':
      return postSyncActiveQueue(apiUrl, payload);
  }
}
