import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Dumbbell,
  History,
  Layers,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { BUILTIN_WORKOUT_TEMPLATES, getMuscleBadgeStyle, getTodayISO } from '../config';
import type { QueueItem, SessionLogEntry, WorkoutTemplate, WorkoutTemplateItem } from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { triggerHaptic } from '../utils/feedback';

interface WorkoutTemplatesSheetProps {
  open: boolean;
  currentQueue: QueueItem[];
  sessionLog: SessionLogEntry[];
  customTemplates: WorkoutTemplate[];
  hapticsEnabled: boolean;
  onClose: () => void;
  onLoadQueueItems: (items: WorkoutTemplateItem[], mode: 'replace' | 'append', label: string) => void;
  onSaveTemplate: (name: string, items: WorkoutTemplateItem[]) => void;
  onDeleteTemplate: (id: string) => void;
  onClearQueue: () => void;
}

export const WorkoutTemplatesSheet: React.FC<WorkoutTemplatesSheetProps> = ({
  open,
  currentQueue,
  sessionLog,
  customTemplates,
  hapticsEnabled,
  onClose,
  onLoadQueueItems,
  onSaveTemplate,
  onDeleteTemplate,
  onClearQueue,
}) => {
  const [newTemplateName, setNewTemplateName] = useState('');
  const [appendMode, setAppendMode] = useState(false);

  useModalBackHandler(open, onClose);

  // Map latest working weight & reps per exercise so starter templates auto-scale to the lifter!
  const latestByExercise = useMemo(() => {
    const map = new Map<string, SessionLogEntry>();
    for (const entry of sessionLog) {
      const key = entry.payload.exercise.trim().toLowerCase();
      if (!key) continue;
      const prev = map.get(key);
      if (
        !prev ||
        entry.payload.date > prev.payload.date ||
        (entry.payload.date === prev.payload.date && entry.loggedAt > prev.loggedAt)
      ) {
        map.set(key, entry);
      }
    }
    return map;
  }, [sessionLog]);

  // Most recent completed workout date's unique exercise list
  const lastSessionGroup = useMemo(() => {
    if (sessionLog.length === 0) return null;
    let newestDate = '';
    for (const e of sessionLog) {
      if (e.payload.date > newestDate) newestDate = e.payload.date;
    }
    if (!newestDate) return null;

    const dayEntries = sessionLog
      .filter((e) => e.payload.date === newestDate)
      .slice()
      .reverse();
    const byExercise = new Map<string, WorkoutTemplateItem>();
    for (const e of dayEntries) {
      const key = e.payload.exercise.trim().toLowerCase();
      const existing = byExercise.get(key);
      if (!existing) {
        byExercise.set(key, {
          muscleGroup: e.payload.muscleGroup,
          exercise: e.payload.exercise,
          sets: e.payload.sets,
          reps: e.payload.reps,
          weight: e.payload.weight,
        });
      } else {
        existing.sets += e.payload.sets;
        existing.weight = Math.max(existing.weight, e.payload.weight);
      }
    }

    return {
      date: newestDate,
      items: Array.from(byExercise.values()),
    };
  }, [sessionLog]);

  if (!open) return null;

  const hydrateTemplateWeights = (items: WorkoutTemplateItem[]): WorkoutTemplateItem[] =>
    items.map((item) => {
      const prev = latestByExercise.get(item.exercise.trim().toLowerCase());
      if (!prev) return item;
      return {
        ...item,
        weight: prev.payload.weight > 0 ? prev.payload.weight : item.weight,
        reps: prev.payload.reps > 0 ? prev.payload.reps : item.reps,
      };
    });

  const savableSourceItems: WorkoutTemplateItem[] =
    currentQueue.length > 0
      ? currentQueue.map((q) => ({
          muscleGroup: q.muscleGroup,
          exercise: q.exercise,
          sets: q.sets,
          reps: q.reps,
          weight: q.weight,
          notes: q.notes,
        }))
      : (lastSessionGroup?.items ?? []);

  const handleCreateTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTemplateName.trim();
    if (!trimmed || savableSourceItems.length === 0) return;
    triggerHaptic(14, hapticsEnabled);
    onSaveTemplate(trimmed, savableSourceItems);
    setNewTemplateName('');
  };

  const mode = currentQueue.length > 0 && appendMode ? 'append' : 'replace';

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Workout Templates & Queue Builder"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        <div className="shrink-0 border-b border-zinc-800/80 px-4 pb-3 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-zinc-700 sm:hidden" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold tracking-tight text-white">
                  Workout Templates
                </h2>
                <p className="text-xs text-zinc-400">
                  Load a routine or repeat your last session into Queue
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Templates"
              className="flex h-[44px] w-[44px] items-center justify-center rounded-xl bg-zinc-800/80 text-zinc-300 transition active:scale-95"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {currentQueue.length > 0 && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAppendMode(false)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition ${
                    !appendMode ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-400'
                  }`}
                >
                  Replace Queue ({currentQueue.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAppendMode(true)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition ${
                    appendMode ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-400'
                  }`}
                >
                  Append
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(12, hapticsEnabled);
                  onClearQueue();
                  onClose();
                }}
                className="text-[11px] font-bold text-rose-400 hover:text-rose-300"
              >
                Clear Queue
              </button>
            </div>
          )}
        </div>

        <div className="app-scroll flex-1 space-y-4 px-4 py-4">
          {/* Repeat Last Session Card */}
          {lastSessionGroup && lastSessionGroup.items.length > 0 && (
            <section className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                    <History className="h-3.5 w-3.5" />
                    <span>
                      Last Session (
                      {lastSessionGroup.date === getTodayISO() ? 'Today' : lastSessionGroup.date})
                    </span>
                  </span>
                  <p className="mt-0.5 text-sm font-extrabold text-white">
                    {lastSessionGroup.items.length} exercise
                    {lastSessionGroup.items.length === 1 ? '' : 's'} with your latest weights
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(15, hapticsEnabled);
                    onLoadQueueItems(lastSessionGroup.items, mode, 'Last Session');
                    onClose();
                  }}
                  className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-extrabold text-zinc-950 transition active:scale-95"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Load</span>
                </button>
              </div>
              <p className="mt-1.5 truncate text-xs text-zinc-300">
                {lastSessionGroup.items.map((i) => i.exercise).join(' · ')}
              </p>
            </section>
          )}

          {/* Save Current Queue / Last Session as Custom Template */}
          {savableSourceItems.length > 0 && (
            <form
              onSubmit={handleCreateTemplate}
              className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-3"
            >
              <label
                htmlFor="save-template-name"
                className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-zinc-300"
              >
                <BookmarkPlus className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  Save {currentQueue.length > 0 ? 'Current Queue' : 'Last Session'} as Template (
                  {savableSourceItems.length} exercises)
                </span>
              </label>
              <div className="flex gap-2">
                <input
                  id="save-template-name"
                  type="text"
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  placeholder="e.g. Work Gym Upper A"
                  maxLength={50}
                  className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-semibold text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newTemplateName.trim()}
                  className="min-h-[42px] shrink-0 rounded-xl bg-zinc-800 px-3.5 text-xs font-extrabold text-emerald-300 transition hover:bg-zinc-700 disabled:opacity-45"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          {/* Saved Custom Templates */}
          {customTemplates.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-400">
                Your Saved Templates
              </h3>
              {customTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-2xl border border-zinc-800 bg-zinc-950/90 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-white">{tpl.name}</p>
                      <p className="text-[11px] text-zinc-400">
                        {tpl.items.length} exercises · auto-uses your latest weights
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onDeleteTemplate(tpl.id)}
                        aria-label={`Delete ${tpl.name}`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-800 hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic(14, hapticsEnabled);
                          onLoadQueueItems(hydrateTemplateWeights(tpl.items), mode, tpl.name);
                          onClose();
                        }}
                        className="flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-extrabold text-zinc-950 active:scale-95"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Load</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Built-in Starter Templates */}
          <div className="space-y-2">
            <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-400">
              Starter Splits (Auto-Matched to Your History)
            </h3>
            {BUILTIN_WORKOUT_TEMPLATES.map((tpl) => (
              <div
                key={tpl.id}
                className="space-y-2 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-extrabold text-white">{tpl.name}</p>
                    <p className="text-[11px] text-zinc-400">{tpl.items.length} exercises</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(14, hapticsEnabled);
                      onLoadQueueItems(hydrateTemplateWeights(tpl.items), mode, tpl.name);
                      onClose();
                    }}
                    className="flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-extrabold text-emerald-300 active:scale-95"
                  >
                    <Dumbbell className="h-3.5 w-3.5" />
                    <span>Load</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1">
                  {tpl.items.map((item) => (
                    <span
                      key={item.exercise}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getMuscleBadgeStyle(
                        item.muscleGroup
                      )}`}
                    >
                      {item.exercise}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
