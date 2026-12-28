import React, { useEffect, useState } from 'react';
import { triggerHaptic } from '../utils/feedback';

interface NumberStepperProps {
  label: string;
  unit?: string;
  value: number;
  step: number;
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  compact?: boolean;
  hapticsEnabled: boolean;
  onChange: (next: number) => void;
}

function roundToStep(val: number, allowDecimal: boolean): number {
  if (!allowDecimal) return Math.round(val);
  return Math.round(val * 100) / 100;
}

export const NumberStepper: React.FC<NumberStepperProps> = ({
  label,
  unit,
  value,
  step,
  min = 0,
  max = 9999,
  allowDecimal = false,
  compact = false,
  hapticsEnabled,
  onChange,
}) => {
  const [draft, setDraft] = useState<string>(String(value));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(value));
    }
  }, [value, isFocused]);

  const clamp = (n: number) => Math.min(max, Math.max(min, roundToStep(n, allowDecimal)));

  const handleAdjust = (delta: number) => {
    triggerHaptic(10, hapticsEnabled);
    const next = clamp(value + delta);
    onChange(next);
    setDraft(String(next));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDraft(raw);
    if (raw.trim() === '' || raw === '.' || raw === '-') return;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      onChange(clamp(parsed));
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    const parsed = Number(draft);
    if (!Number.isFinite(parsed) || draft.trim() === '') {
      setDraft(String(value));
      return;
    }
    const clamped = clamp(parsed);
    onChange(clamped);
    setDraft(String(clamped));
  };

  const decLabel = `-${step}`;
  const incLabel = `+${step}`;

  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between px-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          {label}
        </span>
        {unit && <span className="text-[11px] font-medium text-zinc-500">{unit}</span>}
      </div>

      <div className="flex items-stretch overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/90">
        <button
          type="button"
          onClick={() => handleAdjust(-step)}
          aria-label={`Decrease ${label} by ${step}`}
          className={`flex shrink-0 items-center justify-center bg-zinc-800/80 font-bold text-zinc-100 transition active:bg-zinc-700 ${
            compact
              ? 'min-h-[48px] w-11 text-sm sm:w-12'
              : 'min-h-[50px] w-[68px] text-sm'
          }`}
        >
          {decLabel}
        </button>

        <input
          type="text"
          inputMode={allowDecimal ? 'decimal' : 'numeric'}
          value={draft}
          onFocus={(e) => {
            setIsFocused(true);
            e.currentTarget.select();
          }}
          onChange={handleInputChange}
          onBlur={handleBlur}
          aria-label={label}
          className={`min-w-0 flex-1 bg-transparent text-center font-bold tabular-nums text-white outline-none focus:bg-zinc-900/90 ${
            compact ? 'text-lg' : 'text-2xl'
          }`}
        />

        <button
          type="button"
          onClick={() => handleAdjust(step)}
          aria-label={`Increase ${label} by ${step}`}
          className={`flex shrink-0 items-center justify-center bg-zinc-800/80 font-bold text-zinc-100 transition active:bg-zinc-700 ${
            compact
              ? 'min-h-[48px] w-11 text-sm sm:w-12'
              : 'min-h-[50px] w-[68px] text-sm'
          }`}
        >
          {incLabel}
        </button>
      </div>
    </div>
  );
};
