import React, { useEffect, useState } from 'react';
import { Check, Disc, X } from 'lucide-react';
import type { WeightUnit } from '../types';
import { useModalBackHandler } from '../utils/backStack';
import { triggerHaptic } from '../utils/feedback';
import { calculatePlatesPerSide } from '../utils/pr';

interface PlateCalculatorModalProps {
  open: boolean;
  targetWeight: number;
  unit: WeightUnit;
  hapticsEnabled: boolean;
  onClose: () => void;
  onApplyWeight?: (weight: number, unit: WeightUnit) => void;
}

const LB_BAR_OPTIONS = [
  { label: '45 lb Olympic', weight: 45 },
  { label: '35 lb Women/EZ', weight: 35 },
  { label: '25 lb EZ Curl', weight: 25 },
  { label: '0 lb Sled/Smith', weight: 0 },
] as const;

const KG_BAR_OPTIONS = [
  { label: '20 kg Olympic', weight: 20 },
  { label: '15 kg Olympic', weight: 15 },
  { label: '10 kg EZ Curl', weight: 10 },
  { label: '0 kg Sled/Machine', weight: 0 },
] as const;

function getPlateStyle(plate: number, unit: WeightUnit): { bg: string; height: string } {
  if (unit === 'kg') {
    if (plate >= 25) return { bg: 'bg-rose-500 text-white border-rose-300/40', height: 'h-20' };
    if (plate >= 20) return { bg: 'bg-sky-500 text-white border-sky-300/40', height: 'h-20' };
    if (plate >= 15) return { bg: 'bg-amber-400 text-zinc-950 border-amber-200/50', height: 'h-18' };
    if (plate >= 10) return { bg: 'bg-emerald-500 text-zinc-950 border-emerald-300/50', height: 'h-16' };
    if (plate >= 5) return { bg: 'bg-zinc-200 text-zinc-950 border-white/60', height: 'h-14' };
    return { bg: 'bg-zinc-700 text-zinc-100 border-zinc-500/50', height: 'h-11' };
  }
  if (plate >= 45) return { bg: 'bg-sky-500 text-white border-sky-300/40', height: 'h-20' };
  if (plate >= 35) return { bg: 'bg-amber-400 text-zinc-950 border-amber-200/50', height: 'h-18' };
  if (plate >= 25) return { bg: 'bg-emerald-500 text-zinc-950 border-emerald-300/50', height: 'h-16' };
  if (plate >= 10) return { bg: 'bg-zinc-200 text-zinc-950 border-white/60', height: 'h-14' };
  if (plate >= 5) return { bg: 'bg-rose-500 text-white border-rose-300/40', height: 'h-12' };
  return { bg: 'bg-zinc-700 text-zinc-100 border-zinc-500/50', height: 'h-10' };
}

export const PlateCalculatorModal: React.FC<PlateCalculatorModalProps> = ({
  open,
  targetWeight,
  unit: initialUnit,
  hapticsEnabled,
  onClose,
  onApplyWeight,
}) => {
  const [unit, setUnit] = useState<WeightUnit>(initialUnit);
  const [weight, setWeight] = useState<number>(targetWeight);
  const [barWeight, setBarWeight] = useState<number>(initialUnit === 'kg' ? 20 : 45);

  useModalBackHandler(open, onClose);

  useEffect(() => {
    if (open) {
      setUnit(initialUnit);
      setWeight(targetWeight);
      setBarWeight(initialUnit === 'kg' ? 20 : 45);
    }
  }, [open, targetWeight, initialUnit]);

  if (!open) return null;

  const barOptions = unit === 'kg' ? KG_BAR_OPTIONS : LB_BAR_OPTIONS;
  const loadout = calculatePlatesPerSide(weight, barWeight, unit);

  const expandedVisualPlates: number[] = [];
  for (const item of loadout.platesPerSide) {
    for (let i = 0; i < Math.min(item.count, 8); i++) {
      expandedVisualPlates.push(item.plate);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Plate Calculator"
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up pb-safe flex w-full max-w-md flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl sm:rounded-3xl"
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
              <Disc className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">Plate Calculator</h2>
              <p className="text-xs text-zinc-400">Per-side loading breakdown</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Plate Calculator"
            className="flex h-[42px] w-[42px] items-center justify-center rounded-xl bg-zinc-800 text-zinc-300 transition active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {/* Target Weight + Unit Switcher */}
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-zinc-800 bg-zinc-950 p-3">
            <div>
              <label
                htmlFor="plate-target-wt"
                className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400"
              >
                Target Total Weight
              </label>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <input
                  id="plate-target-wt"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={0}
                  max={2500}
                  value={weight || ''}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setWeight(Math.max(0, Number(e.target.value) || 0))}
                  className="w-28 bg-transparent text-2xl font-black tabular-nums text-white outline-none"
                />
                <span className="text-sm font-bold text-zinc-400">{unit}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 rounded-xl border border-zinc-800 bg-zinc-900 p-1">
              {(['lb', 'kg'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => {
                    if (u === unit) return;
                    triggerHaptic(8, hapticsEnabled);
                    setUnit(u);
                    setBarWeight(u === 'kg' ? 20 : 45);
                  }}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-extrabold uppercase transition ${
                    unit === u ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-400'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          {/* Bar / Sled Selector */}
          <div>
            <span className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
              Bar / Starting Sled Weight
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {barOptions.map((opt) => (
                <button
                  key={opt.weight}
                  type="button"
                  onClick={() => {
                    triggerHaptic(8, hapticsEnabled);
                    setBarWeight(opt.weight);
                  }}
                  className={`min-h-[38px] rounded-xl border px-2.5 text-xs font-bold transition active:scale-95 ${
                    barWeight === opt.weight
                      ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Visual Barbell Sleeve Preview */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/90 p-4 text-center">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              Load Per Side ({loadout.perSideWeight} {unit} / side)
            </p>

            {loadout.platesPerSide.length === 0 ? (
              <p className="mt-3 py-4 text-sm font-semibold text-zinc-400">
                {weight <= barWeight ? `Empty bar (${barWeight} ${unit})` : 'No plates needed'}
              </p>
            ) : (
              <>
                <div className="mt-3 flex min-h-[88px] items-center justify-center gap-1 overflow-x-auto py-1">
                  <div className="h-3.5 w-6 shrink-0 rounded-l-full bg-zinc-600" />
                  <div className="h-6 w-2.5 shrink-0 rounded-xs bg-zinc-500" />
                  {expandedVisualPlates.map((p, idx) => {
                    const style = getPlateStyle(p, unit);
                    return (
                      <div
                        key={`${p}-${idx}`}
                        className={`flex ${style.height} min-w-[26px] items-center justify-center rounded-md border px-1 text-[10px] font-black tabular-nums shadow-md ${style.bg}`}
                      >
                        {p}
                      </div>
                    );
                  })}
                  <div className="h-3 w-5 shrink-0 rounded-r-full bg-zinc-700" />
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                  {loadout.platesPerSide.map((item) => (
                    <span
                      key={item.plate}
                      className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-xs font-extrabold tabular-nums text-emerald-200"
                    >
                      {item.count} × {item.plate} {unit}
                    </span>
                  ))}
                </div>
              </>
            )}

            {loadout.remainderTotal > 0.05 && (
              <div className="mt-3 space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                <p>
                  Standard plates reach <strong>{loadout.achievedWeight} {unit}</strong> (
                  {loadout.remainderTotal} {unit} short).
                </p>
                {onApplyWeight && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onApplyWeight(loadout.nextLowerLoadable, unit);
                        onClose();
                      }}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 py-1.5 font-extrabold text-zinc-100"
                    >
                      Use {loadout.nextLowerLoadable} {unit}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyWeight(loadout.nextHigherLoadable, unit);
                        onClose();
                      }}
                      className="rounded-lg bg-emerald-500 py-1.5 font-extrabold text-zinc-950"
                    >
                      Use {loadout.nextHigherLoadable} {unit}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {onApplyWeight ? (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(12, hapticsEnabled);
                onApplyWeight(loadout.achievedWeight, unit);
                onClose();
              }}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-extrabold text-zinc-950 transition active:scale-95"
            >
              <Check className="h-4 w-4" strokeWidth={3} />
              <span>
                Apply {loadout.achievedWeight} {unit}
              </span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
};
