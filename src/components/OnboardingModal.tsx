import React, { useMemo, useState } from 'react';
import { ArrowRight, Check, Dumbbell, Flame, Scale, Sparkles, Target } from 'lucide-react';
import type { FitnessGoal } from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { computeStarterTargets } from '../utils/tdee';

interface OnboardingModalProps {
  open: boolean;
  initialWeightLb: number;
  initialGoal?: FitnessGoal;
  onComplete: (result: {
    bodyWeightLb: number;
    goal: FitnessGoal;
    calorieTarget: number;
    proteinTarget: number;
    openSettingsAfter: boolean;
  }) => void;
  onSkip: () => void;
}

const GOAL_OPTIONS: Array<{
  id: FitnessGoal;
  label: string;
  desc: string;
}> = [
  { id: 'cut', label: 'Lose Fat', desc: '~450 kcal deficit · high protein' },
  { id: 'maintain', label: 'Maintain / Recomp', desc: 'Balanced maintenance calories' },
  { id: 'bulk', label: 'Build Muscle', desc: '~250 kcal lean surplus' },
];

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  open,
  initialWeightLb,
  initialGoal = 'maintain',
  onComplete,
  onSkip,
}) => {
  const initialSafeWeight =
    initialWeightLb > 60 && initialWeightLb < 500 ? initialWeightLb : 180;
  const [weightDraft, setWeightDraft] = useState<string>(String(initialSafeWeight));
  const [goal, setGoal] = useState<FitnessGoal>(initialGoal);

  useModalBackHandler(open, onSkip);

  const parsedWeight = Number(weightDraft);
  const weightIsValid = Number.isFinite(parsedWeight) && parsedWeight >= 70 && parsedWeight <= 450;
  const effectiveWeightLb = weightIsValid ? parsedWeight : initialSafeWeight;

  const targets = useMemo(
    () => computeStarterTargets(effectiveWeightLb, goal),
    [effectiveWeightLb, goal]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-xs sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Welcome to LiftLog"
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-emerald-500/35 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        <div className="app-scroll overflow-y-auto p-5">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
            <Dumbbell className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-xl font-black tracking-tight text-white">Welcome to LiftLog</h2>
            <p className="text-xs text-zinc-400">
              30-second setup for your daily calories &amp; protein
            </p>
          </div>
        </div>

        <div className="space-y-4">
          {/* Body Weight */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/90 p-3.5">
            <label
              htmlFor="onboard-weight"
              className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400"
            >
              <Scale className="h-3.5 w-3.5 text-sky-400" />
              <span>Current Body Weight (lb)</span>
            </label>
            <div className="mt-1.5 flex items-baseline gap-2">
              <input
                id="onboard-weight"
                type="number"
                inputMode="decimal"
                min={70}
                max={450}
                step="any"
                placeholder="180"
                value={weightDraft}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setWeightDraft(e.target.value)}
                className="w-28 bg-transparent text-3xl font-black tabular-nums text-white outline-none placeholder:text-zinc-600"
              />
              <span className="text-sm font-bold text-zinc-500">lb</span>
            </div>
            {weightDraft.trim() !== '' && !weightIsValid && (
              <p className="mt-1 text-[11px] font-semibold text-amber-300">
                Enter a weight between 70 and 450 lb (using {initialSafeWeight} lb until valid)
              </p>
            )}
          </div>

          {/* Primary Goal */}
          <div>
            <span className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              <Target className="h-3.5 w-3.5 text-emerald-400" />
              <span>Primary Goal</span>
            </span>
            <div className="space-y-1.5">
              {GOAL_OPTIONS.map((opt) => {
                const active = goal === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setGoal(opt.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition active:scale-[0.99] ${
                      active
                        ? 'border-emerald-400/70 bg-emerald-500/15'
                        : 'border-zinc-800 bg-zinc-950/70 hover:border-zinc-700'
                    }`}
                  >
                    <div>
                      <p
                        className={`text-sm font-extrabold ${
                          active ? 'text-emerald-200' : 'text-zinc-200'
                        }`}
                      >
                        {opt.label}
                      </p>
                      <p className="text-[11px] text-zinc-400">{opt.desc}</p>
                    </div>
                    {active && <Check className="h-4 w-4 text-emerald-400" strokeWidth={3} />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Calculated Starter Targets */}
          <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3">
            <div>
              <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                <Flame className="h-3 w-3 text-emerald-400" />
                <span>Daily Calories</span>
              </span>
              <p className="mt-0.5 text-2xl font-black tabular-nums text-white">
                {targets.calorieTarget.toLocaleString()}{' '}
                <span className="text-xs font-semibold text-zinc-400">kcal</span>
              </p>
            </div>
            <div>
              <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                <Sparkles className="h-3 w-3 text-emerald-400" />
                <span>Daily Protein</span>
              </span>
              <p className="mt-0.5 text-2xl font-black tabular-nums text-emerald-300">
                {targets.proteinTarget}
                <span className="text-xs font-semibold text-zinc-400"> g</span>
              </p>
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-zinc-400">
            Works 100% locally with zero setup. LiftLog will also auto-calibrate your real{' '}
            <strong className="text-zinc-200">Adaptive TDEE</strong> in Stats once you log 14 days
            of meals &amp; weight.
          </p>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={() =>
                onComplete({
                  bodyWeightLb: effectiveWeightLb,
                  goal,
                  calorieTarget: targets.calorieTarget,
                  proteinTarget: targets.proteinTarget,
                  openSettingsAfter: false,
                })
              }
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-base font-extrabold text-zinc-950 shadow-md shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.98]"
            >
              <span>Start Tracking</span>
              <ArrowRight className="h-4 w-4" strokeWidth={2.8} />
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  onComplete({
                    bodyWeightLb: effectiveWeightLb,
                    goal,
                    calorieTarget: targets.calorieTarget,
                    proteinTarget: targets.proteinTarget,
                    openSettingsAfter: true,
                  })
                }
                className="flex min-h-[42px] items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800 px-3 text-xs font-bold text-zinc-200 transition hover:bg-zinc-700 active:scale-95"
              >
                Sync &amp; AI Settings
              </button>
              <button
                type="button"
                onClick={onSkip}
                className="flex min-h-[42px] items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-xs font-bold text-zinc-400 transition hover:text-zinc-200 active:scale-95"
              >
                Skip for Now
              </button>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};
