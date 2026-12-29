import React, { useState } from 'react';
import {
  Award,
  Check,
  CheckCheck,
  MessageSquarePlus,
  RotateCcw,
  StickyNote,
} from 'lucide-react';
import { getMuscleBadgeStyle, getTodayISO, RIR_OPTIONS } from '../config';
import type { LogSetPayload, QueueItem } from '../types';
import { triggerHaptic } from '../utils/feedback';
import { formatWeightDelta } from '../utils/pr';
import { NumberStepper } from './NumberStepper';

interface QueueCardProps {
  item: QueueItem;
  bestWeight?: number;
  hapticsEnabled: boolean;
  onStartSetRest?: (exerciseName: string, setNumber: number, totalSets: number) => void;
  onLogSet: (payload: LogSetPayload, queueItemId: string) => void;
}

interface CompletedSetRecord {
  weight: number;
  reps: number;
}

export const QueueCard: React.FC<QueueCardProps> = ({
  item,
  bestWeight,
  hapticsEnabled,
  onStartSetRest,
  onLogSet,
}) => {
  const [weight, setWeight] = useState<number>(item.weight);
  const [reps, setReps] = useState<number>(item.reps);
  const [sets, setSets] = useState<number>(item.sets);
  const [completedSets, setCompletedSets] = useState<CompletedSetRecord[]>([]);
  const [rir, setRir] = useState<string>('');
  const [notes, setNotes] = useState<string>(item.notes ?? '');
  const [showNoteInput, setShowNoteInput] = useState<boolean>(false);

  const totalTargetSets = Math.max(1, Math.round(sets));
  const currentSetNum = Math.min(totalTargetSets, completedSets.length + 1);
  const isFinalSet = completedSets.length >= totalTargetSets - 1;
  const hasExistingPr = typeof bestWeight === 'number' && bestWeight > 0;
  const isNewPr = hasExistingPr && weight > bestWeight;

  const handleToggleRir = (option: string) => {
    triggerHaptic(10, hapticsEnabled);
    setRir((prev) => (prev === option ? '' : option));
  };

  const finalizeExercise = (allSets: CompletedSetRecord[]) => {
    const finalSetsCount = Math.max(1, allSets.length);
    const maxWeight = allSets.reduce((m, s) => Math.max(m, s.weight), Math.max(0, weight));
    const avgReps = Math.max(
      1,
      Math.round(allSets.reduce((sum, s) => sum + s.reps, 0) / finalSetsCount)
    );

    const varied =
      allSets.length > 1 &&
      allSets.some((s) => s.weight !== allSets[0].weight || s.reps !== allSets[0].reps);

    let finalNotes = notes.trim();
    if (varied) {
      const breakdown = allSets.map((s) => `${s.weight}×${s.reps}`).join(', ');
      finalNotes = finalNotes ? `${finalNotes} · Sets: ${breakdown}` : `Sets: ${breakdown}`;
    }

    const payload: LogSetPayload = {
      queueId: item.id,
      date: getTodayISO(),
      muscleGroup: item.muscleGroup,
      exercise: item.exercise,
      sets: finalSetsCount,
      reps: avgReps,
      weight: Math.max(0, maxWeight),
      rir,
      notes: finalNotes,
    };
    onLogSet(payload, item.id);
  };

  const handlePrimarySetAction = () => {
    const thisSet: CompletedSetRecord = {
      weight: Math.max(0, weight),
      reps: Math.max(1, Math.round(reps)),
    };

    if (!isFinalSet) {
      const nextCompleted = [...completedSets, thisSet];
      setCompletedSets(nextCompleted);
      onStartSetRest?.(item.exercise, nextCompleted.length, totalTargetSets);
      return;
    }

    finalizeExercise([...completedSets, thisSet]);
  };

  const handleLogAllRemaining = () => {
    const remainingCount = Math.max(1, totalTargetSets - completedSets.length);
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
    setCompletedSets((prev) => prev.slice(0, -1));
  };

  return (
    <article className="rounded-2xl border border-zinc-800/90 bg-zinc-900/95 p-4 shadow-lg shadow-black/30">
      {/* Header: Exercise title + muscle pill + queued target */}
      <div className="mb-3.5">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${getMuscleBadgeStyle(
              item.muscleGroup
            )}`}
          >
            {item.muscleGroup}
          </span>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium tabular-nums text-zinc-500">
            <span>
              Target {item.sets}×{item.reps} @ {item.weight} lb
              {hasExistingPr && !isNewPr ? ` · PR ${bestWeight} lb` : ''}
            </span>
            {isNewPr && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-300">
                <Award className="h-3 w-3 shrink-0" />
                <span>New PR ({formatWeightDelta(weight - bestWeight!)})</span>
              </span>
            )}
          </div>
        </div>

        <h2 className="text-[18px] font-bold leading-snug tracking-tight text-white">
          {item.exercise}
        </h2>

        {item.notes && !showNoteInput && (
          <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-zinc-400">
            <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <span>{item.notes}</span>
          </p>
        )}

        {/* Set-by-Set Progress Pills */}
        {totalTargetSets > 1 && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {Array.from({ length: totalTargetSets }).map((_, idx) => {
                const done = idx < completedSets.length;
                const active = idx === completedSets.length;
                const rec = completedSets[idx];
                return (
                  <span
                    key={idx}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                      done
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : active
                          ? 'border-zinc-600 bg-zinc-800 text-white'
                          : 'border-zinc-800 bg-zinc-950/60 text-zinc-500'
                    }`}
                  >
                    {done && rec ? `✓ S${idx + 1}: ${rec.weight}×${rec.reps}` : `Set ${idx + 1}`}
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
        )}
      </div>

      {/* Steppers */}
      <div className="space-y-3">
        <NumberStepper
          label="Weight"
          unit="lb"
          value={weight}
          step={2.5}
          min={0}
          max={2500}
          allowDecimal
          hapticsEnabled={hapticsEnabled}
          onChange={setWeight}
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
            onChange={setReps}
          />
          <NumberStepper
            label="Sets"
            value={sets}
            step={1}
            min={1}
            max={50}
            compact
            hapticsEnabled={hapticsEnabled}
            onChange={setSets}
          />
        </div>
      </div>

      {/* Compact RIR selector + Note toggle row */}
      <div className="mt-3.5 flex items-center justify-between gap-2">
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
                  className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border text-xs font-bold transition active:scale-95 ${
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

        <button
          type="button"
          onClick={() => {
            triggerHaptic(10, hapticsEnabled);
            setShowNoteInput((prev) => !prev);
          }}
          className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition active:scale-95 ${
            showNoteInput || notes.trim() !== (item.notes ?? '').trim()
              ? 'border-zinc-700 bg-zinc-800 text-zinc-100'
              : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <MessageSquarePlus className="h-4 w-4" />
          <span>Note</span>
        </button>
      </div>

      {/* Collapsible Note Field */}
      {showNoteInput && (
        <div className="mt-2.5">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Add quick set note (e.g. felt easy, drop set)..."
            maxLength={140}
            className="min-h-[44px] w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 text-sm text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
      )}

      {/* Primary Action: Set-by-Set Countdown + 1-Tap Log All */}
      {!isFinalSet && totalTargetSets > 1 ? (
        <div className="mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={handlePrimarySetAction}
            className="col-span-2 flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 text-sm font-extrabold tracking-tight text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98]"
          >
            <Check className="h-5 w-5" strokeWidth={3} />
            <span>
              Log Set {currentSetNum} of {totalTargetSets}
            </span>
          </button>
          <button
            type="button"
            onClick={handleLogAllRemaining}
            title={`Complete all ${totalTargetSets} sets now`}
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
