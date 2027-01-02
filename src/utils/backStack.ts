import { useEffect, useRef } from 'react';

interface StackEntry {
  id: number;
  onClose: () => void;
}

let nextEntryId = 1;
const modalStack: StackEntry[] = [];
let globalListenersAttached = false;
let hasHistorySentinel = false;
let ignoringPopCount = 0;
let cleanupScheduled = false;

function pushHistorySentinel(): void {
  if (typeof window === 'undefined' || hasHistorySentinel) return;
  const stateMarker = { ...(window.history.state ?? {}), __liftlogModalSentinel: true };
  try {
    window.history.pushState(stateMarker, '');
    hasHistorySentinel = true;
  } catch {
    // Ignore history push errors in restricted environments
  }
}

function scheduleSentinelReconcile(): void {
  if (cleanupScheduled || typeof window === 'undefined') return;
  cleanupScheduled = true;
  queueMicrotask(() => {
    cleanupScheduled = false;
    if (modalStack.length > 0) {
      if (!hasHistorySentinel) {
        pushHistorySentinel();
      }
      return;
    }

    // All modals are closed: pop the single history sentinel if still active on current state
    if (hasHistorySentinel) {
      hasHistorySentinel = false;
      const isOurState = Boolean(
        (window.history.state as { __liftlogModalSentinel?: boolean } | null)
          ?.__liftlogModalSentinel
      );
      if (isOurState) {
        ignoringPopCount += 1;
        try {
          window.history.back();
        } catch {
          ignoringPopCount = Math.max(0, ignoringPopCount - 1);
        }
      }
    }
  });
}

function handleGlobalPopState(): void {
  if (ignoringPopCount > 0) {
    ignoringPopCount -= 1;
    // If a new modal opened before this async history.back() settled, re-arm the sentinel.
    if (modalStack.length > 0) {
      const stillSentinel = Boolean(
        (window.history.state as { __liftlogModalSentinel?: boolean } | null)
          ?.__liftlogModalSentinel
      );
      if (!stillSentinel) {
        hasHistorySentinel = false;
        pushHistorySentinel();
      }
    }
    return;
  }

  hasHistorySentinel = false;
  const top = modalStack.pop();
  if (top) {
    top.onClose();
  }

  // If a parent modal is still open underneath, immediately re-arm the single sentinel
  if (modalStack.length > 0) {
    pushHistorySentinel();
  }
}

function handleGlobalKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || modalStack.length === 0) return;
  const top = modalStack[modalStack.length - 1];
  if (!top) return;
  e.preventDefault();
  top.onClose();
}

function ensureGlobalListeners(): void {
  if (globalListenersAttached || typeof window === 'undefined') return;
  globalListenersAttached = true;
  window.addEventListener('popstate', handleGlobalPopState);
  window.addEventListener('keydown', handleGlobalKeyDown);
}

/**
 * Registers an open modal/sheet in a LIFO back-button stack using a single
 * reconciled history sentinel so out-of-order closes and modal-to-modal transitions
 * never leak phantom history entries or swallow Android Back gestures.
 */
export function useModalBackHandler(open: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    ensureGlobalListeners();

    const entry: StackEntry = {
      id: nextEntryId++,
      onClose: () => onCloseRef.current(),
    };
    modalStack.push(entry);
    pushHistorySentinel();

    return () => {
      const idx = modalStack.findIndex((item) => item.id === entry.id);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      scheduleSentinelReconcile();
    };
  }, [open]);
}
