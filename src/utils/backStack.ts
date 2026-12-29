import { useEffect, useRef } from 'react';

interface StackEntry {
  id: number;
  onClose: () => void;
}

let nextEntryId = 1;
const modalStack: StackEntry[] = [];
let globalListenersAttached = false;
let ignoringPopCount = 0;

function handleGlobalPopState(): void {
  if (ignoringPopCount > 0) {
    ignoringPopCount -= 1;
    return;
  }
  const top = modalStack.pop();
  if (top) {
    top.onClose();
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
 * Registers an open modal/sheet in a LIFO back-button stack so Android Back
 * gestures (APK or PWA) and Escape dismiss the topmost modal instead of exiting.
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

    const stateMarker = { ...(window.history.state ?? {}), __liftlogModalId: entry.id };
    try {
      window.history.pushState(stateMarker, '');
    } catch {
      // Ignore history push errors in restricted environments
    }

    return () => {
      const idx = modalStack.findIndex((item) => item.id === entry.id);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
        const curId = (window.history.state as { __liftlogModalId?: number } | null)
          ?.__liftlogModalId;
        if (curId === entry.id) {
          ignoringPopCount += 1;
          try {
            window.history.back();
          } catch {
            ignoringPopCount = Math.max(0, ignoringPopCount - 1);
          }
        }
      }
    };
  }, [open]);
}
