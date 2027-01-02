import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Award,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Disc,
  Flame,
  History,
  Link2,
  MessageSquarePlus,
  RotateCcw,
  StickyNote,
  TrendingUp,
  X,
} from 'lucide-react';
import { getMuscleBadgeStyle, RIR_OPTIONS } from '../config';
import type {
  CompletedSetRecord,
  LogSetPayload,
  QueueCardDraft,
  QueueItem,
  WeightUnit,
} from '../types';
import {
  buildPayloadsFromCompletedSets,
  evaluateExercisePr,
  formatWeightDelta,
  kgToLb,
  lbToKg,
  type ExerciseHistorySession,
  type ExercisePrRecord,
} from '../utils/pr';
import { computeDoubleProgression } from '../utils/progression';
import { NumberStepper } from './NumberStepper';

export { buildPayloadsFromCompletedSets };

import { triggerHaptic } from '../utils/feedback';

interface QueueCardProps {
  item: QueueItem;
  index?: number;
  totalCount?: number;
  supersetBadge?: string;
  isSupersetFirst?: boolean;
  supersetPartnerName?: string;
  recentHistory?: ExerciseHistorySession[];
  draft?: QueueCardDraft;
  prRecord?: ExercisePrRecord;
  preferredUnit?: WeightUnit;
  preferredRestSeconds?: number;
  hapticsEnabled: boolean;
  onDraftChange: (itemId: string, nextDraft: QueueCardDraft | null) => void;
  onChangeUnitPref?: (exerciseName: string, unit: WeightUnit) => void;
  onOpenPlateCalc?: (weight: number, unit: WeightUnit, onApply: (wt: number, u: WeightUnit) => void) => void;
  onStartSetRest?: (
    exerciseName: string,
    setNumber: number,
    totalSets: number,
    options?: { skipRestTimer?: boolean; supersetNextExercise?: string }
  ) => void;
  onMoveItem?: (queueItemId: string, direction: 'up' | 'down') => void;
  onToggleSupersetWithNext?: (queueItemId: string) => void;
  onRemoveItem?: (queueItemId: string) => void;
  onLogSets: (payloads: LogSetPayload[], queueItemId: string) => void;
}

export const QueueCard: React.FC<QueueCardProps> = ({
  item,
  index = 0,
  totalCount = 1,
  supersetBadge,
  isSupersetFirst = false,
  supersetPartnerName,
  recentHistory = [],
  draft,
  prRecord,
  preferredUnit = 'lb',
  preferredRestSeconds,
  hapticsEnabled,
  onDraftChange,
  onChangeUnitPref,
  onOpenPlateCalc,
  onStartSetRest,
  onMoveItem,
  onToggleSupersetWithNext,
  onRemoveItem,
  onLogSets,
}) => {
  const unit: WeightUnit = draft?.unit ?? preferredUnit;

  // Double-progression engine: automatically prefills the next working target until the
  // user edits or starts logging (a draft exists from that point on).
  const progression = computeDoubleProgression(
    { sets: item.sets, reps: item.reps, weight: item.weight },
    recentHistory
  );
  const prefillWeightLb =
    progression.action === 'no_history' ? item.weight : progression.nextWeightLb;
  const weight =
    draft?.weight ?? (unit === 'kg' && prefillWeightLb > 0 ? lbToKg(prefillWeightLb) : prefillWeightLb);
  const reps = draft?.reps ?? (progression.action === 'no_history' ? item.reps : progression.nextReps);
  const sets = draft?.sets ?? (progression.action === 'no_history' ? item.sets : progression.nextSets);
  const completedSets = draft?.completedSets ?? [];
  const rir = draft?.rir ?? '';
  const notes = draft?.notes ?? (item.notes ?? '');

  const [showNoteInput, setShowNoteInput] = useState<boolean>(false);
  const [nextIsWarmup, setNextIsWarmup] = useState<boolean>(false);
  const [editingSetIdx, setEditingSetIdx] = useState<number | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<boolean>(false);
  const [showHistory, setShowHistory] = useState<boolean>(false);

  const progressionTargetMatches =
    Math.abs(weight - (unit === 'kg' ? lbToKg(progression.nextWeightLb) : progression.nextWeightLb)) < 0.15 &&
    reps === progression.nextReps &&
    sets === progression.nextSets;

  const persistDraft = (patch: Partial<QueueCardDraft>) => {
    onDraftChange(item.id, {
      weight,
      reps,
      sets,
      unit,
      rir,
      notes,
      completedSets,
      updatedAt: new Date().toISOString(),
      ...patch,
    });
  };

  const workingCompletedCount = completedSets.filter((s) => !s.isWarmup).length;
  const totalTargetSets = Math.max(1, Math.round(sets));
  const currentSetNum = Math.min(totalTargetSets, workingCompletedCount + 1);
  const isFinalWorkingSet = !nextIsWarmup && workingCompletedCount >= totalTargetSets - 1;

  const currentWeightLb = unit === 'kg' ? kgToLb(weight) : weight;
  const prEval = evaluateExercisePr(prRecord, currentWeightLb, reps);
  const bestWeight = prRecord?.bestWeight ?? 0;

  const handleSwitchUnit = () => {
    const nextUnit: WeightUnit = unit === 'lb' ? 'kg' : 'lb';
    triggerHaptic(8, hapticsEnabled);
    const converted = nextUnit === 'kg' ? lbToKg(weight) : kgToLb(weight);
    const convertedCompleted = completedSets.map((s) => ({
      ...s,
      weight: nextUnit === 'kg' ? lbToKg(s.weight) : kgToLb(s.weight),
    }));
    onChangeUnitPref?.(item.exercise, nextUnit);
    persistDraft({
      unit: nextUnit,
      weight: converted,
      completedSets: convertedCompleted,
    });
  };

  const handleToggleRir = (option: string) => {
    triggerHaptic(10, hapticsEnabled);
    persistDraft({ rir: rir === option ? '' : option });
  };

  const finalizeExercise = (allSets: CompletedSetRecord[]) => {
    const payloads = buildPayloadsFromCompletedSets({
      item,
      allSets,
      rir,
      notes,
      unit,
    });
    onDraftChange(item.id, null);
    onLogSets(payloads, item.id);
  };

  const handlePrimarySetAction = () => {
    const thisSet: CompletedSetRecord = {
      weight: Math.max(0, weight),
      reps: Math.max(1, Math.round(reps)),
      isWarmup: nextIsWarmup || undefined,
    };

    if (!isFinalWorkingSet) {
      const nextCompleted = [...completedSets, thisSet];
      const nextWorkingDone = nextCompleted.filter((s) => !s.isWarmup).length;
      setNextIsWarmup(false);
      persistDraft({ completedSets: nextCompleted });
      onStartSetRest?.(
        item.exercise,
        thisSet.isWarmup ? nextWorkingDone : nextWorkingDone,
        totalTargetSets,
        isSupersetFirst && !thisSet.isWarmup && supersetPartnerName
          ? { skipRestTimer: true, supersetNextExercise: supersetPartnerName }
          : undefined
      );
      return;
    }

    finalizeExercise([...completedSets, thisSet]);
  };

  const handleLogAllRemaining = () => {
    const remainingCount = Math.max(1, totalTargetSets - workingCompletedCount);
    const filled: CompletedSetRecord[] = [...completedSets];
    for (let i = 0; i < remainingCount; i++) {
      filled.push({
        weight: Math.max(0, weight),
        reps: Math.max(1, Math.round(reps)),
      });
    }
    finalizeExercise(filled);
  };

  const handleUndoSet = () => {
    triggerHaptic(10, hapticsEnabled);
    setEditingSetIdx(null);
    persistDraft({ completedSets: completedSets.slice(0, -1) });
  };

  const handleToggleExistingSetWarmup = (idx: number) => {
    triggerHaptic(8, hapticsEnabled);
    const updated = completedSets.map((s, i) =>
      i === idx ? { ...s, isWarmup: !s.isWarmup } : s
    );
    persistDraft({ completedSets: updated });
  };

  return (
    <article
      className={`rounded-2xl border bg-zinc-900/95 p-4 shadow-lg shadow-black/30 ${
        supersetBadge ? 'border-sky-500/45' : 'border-zinc-800/90'
      }`}
    >
      {/* Header: Exercise title + muscle pill + superset badge + queued target + PR callouts */}
      <div className="mb-3.5">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {supersetBadge && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/50 bg-sky-500/20 px-2 py-0.5 text-[10px] font-extrabold text-sky-300">
                <Link2 className="h-2.5 w-2.5" />
                <span>{supersetBadge}</span>
              </span>
            )}
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${getMuscleBadgeStyle(
                item.muscleGroup
              )}`}
            >
              {item.muscleGroup}
            </span>
            {preferredRestSeconds && (
              <span className="rounded-full border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[10px] font-bold tabular-nums text-zinc-400">
                Rest {preferredRestSeconds}s
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium tabular-nums text-zinc-500">
            <span>
              Target {item.sets}×{item.reps} @ {item.weight} lb
              {bestWeight > 0 && !prEval.isWeightPr ? ` · PR ${bestWeight} lb` : ''}
            </span>
            {prEval.isWeightPr ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-300">
                <Award className="h-3 w-3 shrink-0" />
                <span>Weight PR ({formatWeightDelta(prEval.weightDelta)})</span>
              </span>
            ) : prEval.isRepPr ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                <Award className="h-3 w-3 shrink-0" />
                <span>Rep PR (+{prEval.repDelta} reps)</span>
              </span>
            ) : prEval.is1RmPr ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/50 bg-sky-500/15 px-2 py-0.5 text-[10px] font-extrabold text-sky-300">
                <Award className="h-3 w-3 shrink-0" />
                <span>Est 1RM PR ({prEval.est1Rm} lb)</span>
              </span>
            ) : null}
          </div>
        </div>

        {/* Full-Width Exercise Title (never crowded by action buttons) */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              if (recentHistory.length > 0) {
                triggerHaptic(6, hapticsEnabled);
                setShowHistory((v) => !v);
              }
            }}
            className="group block w-full text-left"
            title={
              recentHistory.length > 0
                ? 'Tap to view last 5 sessions & 1RM trend'
                : undefined
            }
          >
            <h2 className="flex items-start justify-between gap-2 text-[18px] font-bold leading-snug tracking-tight text-white group-hover:text-emerald-200">
              <span className="break-words">{item.exercise}</span>
              {recentHistory.length > 0 && (
                <span className="mt-1 inline-flex shrink-0 items-center text-zinc-500">
                  {showHistory ? (
                    <ChevronUp className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </span>
              )}
            </h2>
          </button>

          {/* Dedicated Action Toolbar Row underneath the Exercise Name */}
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleSwitchUnit}
                title="Toggle lb / kg for cable stacks or metric plates"
                className="rounded-lg border border-zinc-700 bg-zinc-800/90 px-2 py-1 text-[10px] font-extrabold uppercase text-zinc-200 transition hover:border-emerald-500/40 active:scale-95"
              >
                {unit}
              </button>
              {onOpenPlateCalc && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(8, hapticsEnabled);
                    onOpenPlateCalc(weight, unit, (nextWt, nextU) => {
                      onChangeUnitPref?.(item.exercise, nextU);
                      persistDraft({ weight: nextWt, unit: nextU });
                    });
                  }}
                  title="Open Plate Calculator"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[10px] font-bold text-emerald-300 transition hover:border-emerald-500/40 active:scale-95"
                >
                  <Disc className="h-3 w-3" />
                  <span>Plates</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1">
              {confirmRemove && onRemoveItem ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(12, hapticsEnabled);
                      onRemoveItem(item.id);
                    }}
                    className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[10px] font-extrabold text-rose-300 transition active:scale-95"
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(false)}
                    className="rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1 text-[10px] font-bold text-zinc-300 transition active:scale-95"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  {onToggleSupersetWithNext && index < totalCount - 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(8, hapticsEnabled);
                        onToggleSupersetWithNext(item.id);
                      }}
                      aria-label={
                        isSupersetFirst
                          ? `Unlink superset for ${item.exercise}`
                          : `Link ${item.exercise} as superset with next exercise`
                      }
                      title={
                        isSupersetFirst
                          ? 'Unlink superset'
                          : 'Link as Superset (A1/A2) with next card'
                      }
                      className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[10px] font-bold transition active:scale-95 ${
                        isSupersetFirst
                          ? 'border-sky-400/60 bg-sky-500/20 text-sky-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-sky-500/40 hover:text-sky-300'
                      }`}
                    >
                      <Link2 className="h-3 w-3" />
                      <span>{isSupersetFirst ? 'Linked' : 'Superset'}</span>
                    </button>
                  )}
                  {onMoveItem && totalCount > 1 && (
                    <>
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => {
                          triggerHaptic(6, hapticsEnabled);
                          onMoveItem(item.id, 'up');
                        }}
                        aria-label={`Move ${item.exercise} up`}
                        title="Move up"
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-400 transition hover:text-white active:scale-95 disabled:opacity-25"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={index >= totalCount - 1}
                        onClick={() => {
                          triggerHaptic(6, hapticsEnabled);
                          onMoveItem(item.id, 'down');
                        }}
                        aria-label={`Move ${item.exercise} down`}
                        title="Move down"
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-400 transition hover:text-white active:scale-95 disabled:opacity-25"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  {onRemoveItem && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(8, hapticsEnabled);
                        setConfirmRemove(true);
                      }}
                      aria-label={`Remove ${item.exercise} from queue`}
                      title="Remove exercise from queue"
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-500 transition hover:border-rose-500/40 hover:text-rose-400 active:scale-95"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Double-Progression Next-Target Pill */}
        {progression.action !== 'no_history' && completedSets.length === 0 && (
          <div className="mt-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-emerald-300">
                <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  Next target: {progression.label}
                  <span className="ml-1 rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] font-extrabold uppercase text-emerald-200">
                    {progression.repMin}–{progression.repMax} reps
                  </span>
                </span>
              </span>
              {!progressionTargetMatches && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(10, hapticsEnabled);
                    const nextWt =
                      unit === 'kg'
                        ? lbToKg(progression.nextWeightLb)
                        : progression.nextWeightLb;
                    persistDraft({
                      weight: nextWt,
                      reps: progression.nextReps,
                      sets: progression.nextSets,
                    });
                  }}
                  className="shrink-0 rounded-lg bg-emerald-500 px-2 py-0.5 text-[10px] font-extrabold text-zinc-950 transition active:scale-95"
                >
                  Apply
                </button>
              )}
            </div>
            <p className="mt-0.5 pl-5 text-[10px] leading-snug text-emerald-200/70">
              {progression.reason}
            </p>
          </div>
        )}

        {/* Collapsible Mini History + 1RM Sparkline */}
        {showHistory && recentHistory.length > 0 && (
          <div className="mt-2 space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/90 p-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-zinc-400">
                <History className="h-3 w-3 text-emerald-400" />
                <span>Last {recentHistory.length} Sessions</span>
              </span>
              {recentHistory.length >= 2 && (
                <span className="text-[10px] font-bold tabular-nums text-sky-300">
                  Est 1RM: {recentHistory[0].est1Rm} lb
                </span>
              )}
            </div>

            {recentHistory.length >= 2 && (() => {
              const chrono = [...recentHistory].reverse();
              const vals = chrono.map((s) => s.est1Rm);
              const minV = Math.min(...vals) - 5;
              const maxV = Math.max(...vals) + 5;
              const span = Math.max(10, maxV - minV);
              const path = chrono
                .map((s, i) => {
                  const x = 6 + (i / (chrono.length - 1)) * 228;
                  const y = 30 - ((s.est1Rm - minV) / span) * 24;
                  return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <svg viewBox="0 0 240 34" className="h-8 w-full overflow-visible">
                  <path
                    d={path}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {chrono.map((s, i) => {
                    const x = 6 + (i / (chrono.length - 1)) * 228;
                    const y = 30 - ((s.est1Rm - minV) / span) * 24;
                    return (
                      <circle
                        key={s.date}
                        cx={x}
                        cy={y}
                        r={i === chrono.length - 1 ? 3 : 2}
                        fill={i === chrono.length - 1 ? '#10b981' : '#38bdf8'}
                      />
                    );
                  })}
                </svg>
              );
            })()}

            <div className="space-y-1">
              {recentHistory.map((h) => (
                <div
                  key={h.date}
                  className="flex items-center justify-between text-[11px] tabular-nums"
                >
                  <span className="text-zinc-500">{h.date}</span>
                  <span className="font-bold text-zinc-200">
                    {h.sets}×{h.topReps} @ {h.topWeight} lb
                    {h.rir ? <span className="ml-1 text-emerald-400">RIR {h.rir}</span> : null}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {item.notes && !showNoteInput && (
          <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-zinc-400">
            <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <span>{item.notes}</span>
          </p>
        )}

        {/* Set-by-Set Interactive Progress Pills (Tap any completed pill to edit or toggle Warmup) */}
        {(totalTargetSets > 1 || completedSets.length > 0) && (
          <div className="mt-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {completedSets.map((rec, idx) => {
                  const isEditing = editingSetIdx === idx;
                  return (
                    <button
                      key={`done-${idx}`}
                      type="button"
                      onClick={() => setEditingSetIdx(isEditing ? null : idx)}
                      title="Tap to edit this set or toggle Warmup"
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold tabular-nums transition active:scale-95 ${
                        isEditing
                          ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                          : rec.isWarmup
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                            : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {rec.isWarmup ? `W: ${rec.weight}×${rec.reps}` : `✓ ${rec.weight}×${rec.reps}`}
                    </button>
                  );
                })}

                {Array.from({
                  length: Math.max(0, totalTargetSets - workingCompletedCount),
                }).map((_, remIdx) => {
                  const setNumber = workingCompletedCount + remIdx + 1;
                  const active = remIdx === 0;
                  return (
                    <span
                      key={`rem-${setNumber}`}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                        active
                          ? 'border-zinc-600 bg-zinc-800 text-white'
                          : 'border-zinc-800 bg-zinc-950/60 text-zinc-500'
                      }`}
                    >
                      Set {setNumber}
                    </span>
                  );
                })}
              </div>

              {completedSets.length > 0 && (
                <button
                  type="button"
                  onClick={handleUndoSet}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Undo</span>
                </button>
              )}
            </div>

            {/* Inline editor for an already-logged set pill */}
            {editingSetIdx !== null && completedSets[editingSetIdx] && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-zinc-950 p-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-zinc-400">
                    <span>Wt</span>
                    <input
                      type="number"
                      step="any"
                      value={completedSets[editingSetIdx].weight}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        const next = completedSets.map((s, i) =>
                          i === editingSetIdx ? { ...s, weight: val } : s
                        );
                        persistDraft({ completedSets: next });
                      }}
                      className="w-16 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 font-bold tabular-nums text-white"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-zinc-400">
                    <span>Reps</span>
                    <input
                      type="number"
                      value={completedSets[editingSetIdx].reps}
                      onChange={(e) => {
                        const val = Math.max(1, Math.round(Number(e.target.value) || 1));
                        const next = completedSets.map((s, i) =>
                          i === editingSetIdx ? { ...s, reps: val } : s
                        );
                        persistDraft({ completedSets: next });
                      }}
                      className="w-14 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 font-bold tabular-nums text-white"
                    />
                  </label>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleToggleExistingSetWarmup(editingSetIdx)}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-extrabold ${
                      completedSets[editingSetIdx].isWarmup
                        ? 'border-amber-400/60 bg-amber-500/20 text-amber-300'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    Warmup
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingSetIdx(null)}
                    className="rounded-lg bg-sky-500 px-2.5 py-1 text-[11px] font-extrabold text-zinc-950"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Steppers */}
      <div className="space-y-3">
        <NumberStepper
          label="Weight"
          unit={unit === 'kg' ? `kg (≈ ${currentWeightLb} lb)` : 'lb'}
          value={weight}
          step={unit === 'kg' ? 2.5 : 2.5}
          min={0}
          max={2500}
          allowDecimal
          hapticsEnabled={hapticsEnabled}
          onChange={(nextWt) => persistDraft({ weight: nextWt })}
        />

        <div className="grid grid-cols-2 gap-2.5">
          <NumberStepper
            label="Reps"
            value={reps}
            step={1}
            min={1}
            max={200}
            compact
            hapticsEnabled={hapticsEnabled}
            onChange={(nextReps) => persistDraft({ reps: nextReps })}
          />
          <NumberStepper
            label="Working Sets"
            value={sets}
            step={1}
            min={1}
            max={50}
            compact
            hapticsEnabled={hapticsEnabled}
            onChange={(nextSets) => persistDraft({ sets: nextSets })}
          />
        </div>
      </div>

      {/* Compact RIR selector + Warmup toggle + Note toggle row */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="mr-0.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            RIR
          </span>
          <div className="flex items-center gap-1">
            {RIR_OPTIONS.map((option) => {
              const selected = rir === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => handleToggleRir(option)}
                  aria-pressed={selected}
                  className={`flex min-h-[42px] min-w-[40px] items-center justify-center rounded-xl border text-xs font-bold transition active:scale-95 ${
                    selected
                      ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {option}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(8, hapticsEnabled);
              setNextIsWarmup((v) => !v);
            }}
            title="Mark next set as a warmup set (starts rest without consuming a working set)"
            className={`flex min-h-[42px] items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition active:scale-95 ${
              nextIsWarmup
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-300'
                : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            <span>W</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(10, hapticsEnabled);
              setShowNoteInput((prev) => !prev);
            }}
            className={`flex min-h-[42px] items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition active:scale-95 ${
              showNoteInput || notes.trim() !== (item.notes ?? '').trim()
                ? 'border-zinc-700 bg-zinc-800 text-zinc-100'
                : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Note</span>
          </button>
        </div>
      </div>

      {/* Collapsible Note Field */}
      {showNoteInput && (
        <div className="mt-2.5">
          <input
            type="text"
            value={notes}
            onChange={(e) => persistDraft({ notes: e.target.value })}
            placeholder="Add quick set note (e.g. felt easy, drop set)..."
            maxLength={140}
            className="min-h-[44px] w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 text-sm text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
      )}

      {/* Primary Action: Warmup / Set-by-Set Countdown + 1-Tap Log All */}
      {!isFinalWorkingSet && (totalTargetSets > 1 || nextIsWarmup) ? (
        <div className="mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handlePrimarySetAction}
            className={`col-span-2 flex min-h-[52px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-extrabold tracking-tight text-zinc-950 shadow-md transition active:scale-[0.98] ${
              nextIsWarmup
                ? 'bg-amber-400 shadow-amber-500/20 hover:bg-amber-300'
                : 'bg-emerald-500 shadow-emerald-500/20 hover:bg-emerald-400'
            }`}
          >
            <Check className="h-5 w-5" strokeWidth={3} />
            <span>
              {nextIsWarmup
                ? 'Log Warmup Set'
                : `Log Set ${currentSetNum} of ${totalTargetSets}`}
            </span>
          </button>
          <button
            type="button"
            onClick={handleLogAllRemaining}
            title={`Complete all ${totalTargetSets} working sets now`}
            className="flex min-h-[52px] items-center justify-center gap-1 rounded-xl border border-zinc-700 bg-zinc-800 px-2.5 text-xs font-extrabold text-zinc-200 transition hover:bg-zinc-700 active:scale-[0.98]"
          >
            <CheckCheck className="h-4 w-4 text-emerald-400" />
            <span>All {totalTargetSets}</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handlePrimarySetAction}
          className="mt-4 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold tracking-tight text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98]"
        >
          <Check className="h-5 w-5" strokeWidth={3} />
          <span>
            {totalTargetSets > 1
              ? `Finish Exercise (Set ${totalTargetSets} of ${totalTargetSets})`
              : 'Complete Set'}
          </span>
        </button>
      )}
    </article>
  );
};
