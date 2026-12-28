import React from 'react';
import { BarChart3, ClipboardCheck, ListChecks, Utensils } from 'lucide-react';
import type { ActiveTab } from '../types';

interface BottomNavProps {
  activeTab: ActiveTab;
  queueCount: number;
  todayMealCount: number;
  pendingNutritionCount: number;
  sessionCount: number;
  pendingCount: number;
  isSundayMorning: boolean;
  onSelectTab: (tab: ActiveTab) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  queueCount,
  todayMealCount,
  pendingNutritionCount,
  sessionCount,
  pendingCount,
  isSundayMorning,
  onSelectTab,
}) => {
  return (
    <nav
      aria-label="Primary Navigation"
      className="pb-safe shrink-0 border-t border-zinc-800/90 bg-zinc-950/95 backdrop-blur-md"
    >
      <div className="mx-auto grid max-w-lg grid-cols-4 px-1.5 py-1.5">
        <button
          type="button"
          onClick={() => onSelectTab('queue')}
          className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl transition active:scale-95 ${
            activeTab === 'queue'
              ? 'text-emerald-400'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <div className="relative">
            <ListChecks className="h-5 w-5" strokeWidth={activeTab === 'queue' ? 2.4 : 2} />
            {queueCount > 0 && (
              <span className="absolute -right-3.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-extrabold text-zinc-950">
                {queueCount}
              </span>
            )}
          </div>
          <span className="text-[11px] font-bold tracking-wide">Queue</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('nutrition')}
          className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl transition active:scale-95 ${
            activeTab === 'nutrition'
              ? 'text-emerald-400'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <div className="relative">
            <Utensils className="h-5 w-5" strokeWidth={activeTab === 'nutrition' ? 2.4 : 2} />
            {pendingNutritionCount > 0 ? (
              <span className="absolute -right-3.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-extrabold text-zinc-950">
                {pendingNutritionCount}
              </span>
            ) : todayMealCount > 0 ? (
              <span className="absolute -right-3.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-zinc-700 px-1 text-[10px] font-extrabold text-zinc-100">
                {todayMealCount}
              </span>
            ) : null}
          </div>
          <span className="text-[11px] font-bold tracking-wide">Nutrition</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('stats')}
          className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl transition active:scale-95 ${
            activeTab === 'stats'
              ? 'text-emerald-400'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <div className="relative">
            <BarChart3 className="h-5 w-5" strokeWidth={activeTab === 'stats' ? 2.4 : 2} />
            {isSundayMorning && activeTab !== 'stats' && (
              <span className="absolute -right-1.5 -top-1 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-zinc-950" />
            )}
          </div>
          <span className="text-[11px] font-bold tracking-wide">Stats</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('session')}
          className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl transition active:scale-95 ${
            activeTab === 'session'
              ? 'text-emerald-400'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <div className="relative">
            <ClipboardCheck
              className="h-5 w-5"
              strokeWidth={activeTab === 'session' ? 2.4 : 2}
            />
            {pendingCount > 0 ? (
              <span className="absolute -right-3.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-extrabold text-zinc-950">
                {pendingCount}
              </span>
            ) : sessionCount > 0 ? (
              <span className="absolute -right-3.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-zinc-700 px-1 text-[10px] font-extrabold text-zinc-100">
                {sessionCount}
              </span>
            ) : null}
          </div>
          <span className="text-[11px] font-bold tracking-wide">Log</span>
        </button>
      </div>
    </nav>
  );
};
