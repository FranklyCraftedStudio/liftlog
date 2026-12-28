import { DEFAULT_SETTINGS, MOCK_EXERCISES, STORAGE_KEYS } from '../config';
import type {
  AppSettings,
  OfflineQueueEntry,
  QueueItem,
  SessionLogEntry,
} from '../types';

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJSON<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota / private mode errors
  }
}

export function loadSettings(): AppSettings {
  const saved = readJSON<Partial<AppSettings>>(STORAGE_KEYS.settings, {});
  return {
    apiUrl: typeof saved.apiUrl === 'string' ? saved.apiUrl : DEFAULT_SETTINGS.apiUrl,
    defaultRestSeconds:
      typeof saved.defaultRestSeconds === 'number' && saved.defaultRestSeconds >= 15
        ? saved.defaultRestSeconds
        : DEFAULT_SETTINGS.defaultRestSeconds,
    soundEnabled:
      typeof saved.soundEnabled === 'boolean'
        ? saved.soundEnabled
        : DEFAULT_SETTINGS.soundEnabled,
    hapticsEnabled:
      typeof saved.hapticsEnabled === 'boolean'
        ? saved.hapticsEnabled
        : DEFAULT_SETTINGS.hapticsEnabled,
  };
}

export function saveSettings(settings: AppSettings): void {
  writeJSON(STORAGE_KEYS.settings, settings);
}

export function loadCachedQueue(): QueueItem[] | null {
  return readJSON<QueueItem[] | null>(STORAGE_KEYS.queueCache, null);
}

export function saveCachedQueue(queue: QueueItem[]): void {
  writeJSON(STORAGE_KEYS.queueCache, queue);
}

export function loadCachedExercises(): string[] {
  const cached = readJSON<string[]>(STORAGE_KEYS.exercisesCache, []);
  return cached.length > 0 ? cached : MOCK_EXERCISES;
}

export function saveCachedExercises(exercises: string[]): void {
  writeJSON(STORAGE_KEYS.exercisesCache, exercises);
}

export function loadSessionLog(): SessionLogEntry[] {
  return readJSON<SessionLogEntry[]>(STORAGE_KEYS.sessionLog, []);
}

export function saveSessionLog(entries: SessionLogEntry[]): void {
  writeJSON(STORAGE_KEYS.sessionLog, entries);
}

export function loadOfflineQueue(): OfflineQueueEntry[] {
  return readJSON<OfflineQueueEntry[]>(STORAGE_KEYS.offlineQueue, []);
}

export function saveOfflineQueue(entries: OfflineQueueEntry[]): void {
  writeJSON(STORAGE_KEYS.offlineQueue, entries);
}

export function loadLastSyncAt(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.lastSyncAt);
  } catch {
    return null;
  }
}

export function saveLastSyncAt(iso: string): void {
  try {
    localStorage.setItem(STORAGE_KEYS.lastSyncAt, iso);
  } catch {
    // Ignore storage errors
  }
}
