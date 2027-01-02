import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { ToastMessage } from '../types';

interface ToastProps {
  toast: ToastMessage | null;
}

export const Toast: React.FC<ToastProps> = ({ toast }) => {
  if (!toast) return null;

  const styles: Record<ToastMessage['variant'], string> = {
    success: 'border-emerald-500/40 bg-zinc-900/95 text-emerald-200',
    warning: 'border-amber-500/40 bg-zinc-900/95 text-amber-200',
    info: 'border-zinc-700 bg-zinc-900/95 text-zinc-100',
    error: 'border-rose-500/40 bg-zinc-900/95 text-rose-200',
  };

  const Icon =
    toast.variant === 'success'
      ? CheckCircle2
      : toast.variant === 'warning'
        ? AlertTriangle
        : toast.variant === 'error'
          ? XCircle
          : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`animate-toast-in pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+68px)] z-[60] flex max-w-[calc(100vw-24px)] items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold shadow-xl shadow-black/60 backdrop-blur-md ${styles[toast.variant]}`}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{toast.message}</span>
    </div>
  );
};
