export interface QueueItem {
  row?: number;
  id: string;
  date: string;
  muscleGroup: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
  notes?: string;
}

export interface QueueApiResponse {
  queue: QueueItem[];
  exercises: string[];
}

export interface LogSetPayload {
  queueId: string;
  date: string;
  muscleGroup: string;
  exercise: string;
  sets: number;
  reps: number;
  weight: number;
  rir: string;
  notes: string;
  avgHr?: number;
  peakHr?: number;
}

export interface LogSetResponse {
  ok: boolean;
  tab?: string;
  row?: number;
  error?: string;
}

export type SyncStatus = 'synced' | 'mock' | 'pending';

export interface SessionLogEntry {
  localId: string;
  loggedAt: string;
  payload: LogSetPayload;
  status: SyncStatus;
  tab?: string;
  row?: number;
  lastError?: string;
}

export interface OfflineQueueEntry {
  localId: string;
  queuedAt: string;
  payload: LogSetPayload;
}

export interface AppSettings {
  apiUrl: string;
  defaultRestSeconds: number;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
}

export interface ToastMessage {
  id: string;
  message: string;
  variant: 'success' | 'warning' | 'info' | 'error';
}

export type ActiveTab = 'queue' | 'session';
