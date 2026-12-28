import React, { useState } from 'react';
import { Check, MessageSquarePlus, StickyNote } from 'lucide-react';
import { getMuscleBadgeStyle, getTodayISO, RIR_OPTIONS } from '../config';
import type { LogSetPayload, QueueItem } from '../types';
import { triggerHaptic } from '../utils/feedback';
import { NumberStepper } from './NumberStepper';

interface QueueCardProps {
  item: QueueItem;
  hapticsEnabled: boolean;
  onLogSet: (payload: LogSetPayload, queueItemId: string) => void;
}

export const QueueCard: React.FC<QueueCardProps> = ({
  item,
  hapticsEnabled,
  onLogSet,
}) => {
  const [weight, setWeight] = useState<number>(item.weight);
  const [reps, setReps] = useState<number>(item.reps);
  const [sets, setSets] = useState<number>(item.sets);
  const [rir, setRir] = useState<string>('');
  const [notes, setNotes] = useState<string>(item.notes ?? '');
  const [showNoteInput, setShowNoteInput] = useState<boolean>(false);

  const handleToggleRir = (option: string) => {
    triggerHaptic(10, hapticsEnabled);
    setRir((prev) => (prev === option ? '' : option));
  };

  const handleSubmit = () => {
    const payload: LogSetPayload = {
      queueId: item.id,
      date: getTodayISO(),
      muscleGroup: item.muscleGroup,
      exercise: item.exercise,
      sets: Math.max(1, Math.round(sets)),
      reps: Math.max(1, Math.round(reps)),
      weight: Math.max(0, weight),
      rir,
      notes: notes.trim(),
    };
    onLogSet(payload, item.id);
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
          <span className="text-[11px] font-medium tabular-nums text-zinc-500">
            Target {item.sets}×{item.reps} @ {item.weight} lb
          </span>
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

      {/* Primary Action */}
      <button
        type="button"
        onClick={handleSubmit}
        className="mt-4 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold tracking-tight text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98]"
      >
        <Check className="h-5 w-5" strokeWidth={3} />
        <span>Complete Set</span>
      </button>
    </article>
  );
};
