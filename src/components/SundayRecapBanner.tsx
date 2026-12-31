import React from 'react';
import { Sun } from 'lucide-react';

interface SundayRecapBannerProps {
  onOpenRecap: () => void;
  onDismiss: () => void;
}

export const SundayRecapBanner: React.FC<SundayRecapBannerProps> = ({
  onOpenRecap,
  onDismiss,
}) => {
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-400/35 bg-gradient-to-r from-amber-500/15 to-emerald-500/10 px-3.5 py-3">
      <button
        type="button"
        onClick={onOpenRecap}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <Sun className="h-5 w-5 shrink-0 text-amber-300" />
        <div className="min-w-0">
          <p className="truncate text-sm font-extrabold text-white">
            Sunday Nutrition Recap Ready
          </p>
          <p className="truncate text-xs text-amber-200/85">
            Tap to view your weekly calories, protein &amp; lifting stats
          </p>
        </div>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-zinc-400 hover:text-white"
      >
        Hide
      </button>
    </div>
  );
};
