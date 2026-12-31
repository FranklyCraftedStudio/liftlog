import React from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackMode?: 'fullscreen' | 'modal';
  onDismissModal?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected application error',
    };
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
    if (this.props.onDismissModal) {
      this.props.onDismissModal();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallbackMode === 'modal') {
      return (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
          onClick={this.handleReset}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-900 p-5 text-center shadow-2xl"
          >
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/15 text-amber-300">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h3 className="text-base font-extrabold text-white">Feature unavailable offline</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              Could not load scanner module while offline. Reconnect briefly once to cache it, or
              enter the barcode digits manually.
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-extrabold text-zinc-950 transition active:scale-95"
            >
              <X className="h-4 w-4" />
              <span>Close</span>
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="flex h-[100dvh] w-full flex-col items-center justify-center bg-zinc-950 px-6 text-center text-zinc-50">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
          <AlertTriangle className="h-7 w-7" />
        </div>
        <h1 className="text-lg font-extrabold text-white">Something went wrong</h1>
        <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-zinc-400">
          {this.state.message || 'An unexpected display error occurred. Your local logs are safe.'}
        </p>
        <button
          type="button"
          onClick={this.handleReset}
          className="mt-5 inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-extrabold text-zinc-950 transition active:scale-95"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Reload LiftLog</span>
        </button>
      </div>
    );
  }
}
