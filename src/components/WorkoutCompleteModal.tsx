import React from 'react';
import { Award, CheckCircle2, Clock, Dumbbell, Flame, X } from 'lucide-react';
import { estimateActivityCalories } from '../config';
import { useModalBackHandler } from '../utils/backStack';

export interface WorkoutSummaryData {
  durationMinutes: number;
  exercisesCount: number;
  totalSets: number;
  totalVolumeLb: number;
  prsHit: string[];
}

interface WorkoutCompleteModalProps {
  open: boolean;
  summary: WorkoutSummaryData | null;
  currentWeightLb: number;
  onClose: () => void;
  onLogWorkoutBurn: (durationMinutes: number, caloriesBurned: number) => void;
}

export const WorkoutCompleteModal: React.FC<WorkoutCompleteModalProps> = ({
  open,
  summary,
  currentWeightLb,
  onClose,
  onLogWorkoutBurn,
}) => {
  useModalBackHandler(open, onClose);

  if (!open || !summary) return null;

  const safeMinutes = Math.max(10, Math.min(240, Math.round(summary.durationMinutes || 45)));
  const estCalories = estimateActivityCalories(
    'Weightlifting',
    safeMinutes,
    'Moderate',
    currentWeightLb
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Workout Complete Summary"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe w-full max-w-md rounded-t-3xl border border-emerald-500/35 bg-zinc-900 p-5 shadow-2xl sm:rounded-3xl"
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold tracking-tight text-white">
                Workout Complete!
              </h2>
              <p className="text-xs text-zinc-400">Every exercise in your queue is logged</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close summary"
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-800 text-zinc-300 transition active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-center">
            <Clock className="mx-auto mb-1 h-4 w-4 text-sky-400" />
            <p className="text-lg font-black tabular-nums text-white">{safeMinutes}m</p>
            <p className="text-[10px] font-bold uppercase text-zinc-500">Duration</p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-center">
            <Dumbbell className="mx-auto mb-1 h-4 w-4 text-emerald-400" />
            <p className="text-lg font-black tabular-nums text-white">{summary.totalSets}</p>
            <p className="text-[10px] font-bold uppercase text-zinc-500">Working Sets</p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-center">
            <Flame className="mx-auto mb-1 h-4 w-4 text-amber-400" />
            <p className="text-lg font-black tabular-nums text-white">
              {summary.totalVolumeLb >= 10000
                ? `${(summary.totalVolumeLb / 1000).toFixed(1)}k`
                : summary.totalVolumeLb.toLocaleString()}
            </p>
            <p className="text-[10px] font-bold uppercase text-zinc-500">Volume (lb)</p>
          </div>
        </div>

        {summary.prsHit.length > 0 && (
          <div className="mt-3 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
              <Award className="h-3.5 w-3.5" />
              <span>PRs Hit This Session ({summary.prsHit.length})</span>
            </div>
            <ul className="mt-1 space-y-0.5 text-xs font-semibold text-amber-100">
              {summary.prsHit.slice(0, 4).map((pr, i) => (
                <li key={i} className="truncate">
                  • {pr}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={() => {
              onLogWorkoutBurn(safeMinutes, estCalories);
              onClose();
            }}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98]"
          >
            <Flame className="h-4 w-4" />
            <span>
              Log {safeMinutes}m Weightlifting Burn (~{estCalories} kcal)
            </span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-xs font-bold text-zinc-300 transition hover:text-white active:scale-[0.98]"
          >
            Done Without Burn Log
          </button>
        </div>
      </div>
    </div>
  );
};
