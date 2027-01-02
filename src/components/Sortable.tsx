import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { GripHorizontal } from 'lucide-react';
import {
  CARD_ORDER_RESET_EVENT,
  loadCardOrder,
  mergeOrder,
  moveIdInOrder,
  replaceVisibleOrder,
  saveCardOrder,
} from '../utils/cardOrder';
import { triggerHaptic } from '../utils/feedback';

interface SortableGroupContextValue {
  groupId: string;
  hapticsEnabled: boolean;
  getRank: (id: string) => number;
  registerItem: (id: string) => () => void;
  startDrag: (id: string, clientY: number) => void;
  moveBy: (id: string, direction: 'up' | 'down') => void;
}

const SortableGroupContext = createContext<SortableGroupContextValue | null>(null);

export interface SortableGroupProps {
  /** localStorage scope for the saved card order (uncontrolled mode). */
  scope?: string;
  /** Explicit current order (controlled mode, e.g. workout queue). */
  order?: string[];
  onReorder?: (nextOrder: string[]) => void;
  className?: string;
  hapticsEnabled?: boolean;
  children: React.ReactNode;
}

interface DragState {
  id: string;
  startY: number;
  initialTop: number;
  /** Offset from the pointer to the dragged card's vertical center. */
  centerOffset: number;
  pointerY: number;
  raf: number;
  visualOrder: string[];
  layoutRects: Map<string, { top: number; height: number }>;
  cleanup: () => void;
}

const FLIP_MS = 200;
const SETTLE_MS = 180;
const CLEANUP_MS = 250;

function getDirectItems(container: HTMLElement | null): Map<string, HTMLElement> {
  const map = new Map<string, HTMLElement>();
  if (!container) return map;
  for (const child of Array.from(container.children)) {
    const el = child as HTMLElement;
    if (el.dataset.sortableItem === 'true' && el.dataset.sortableId) {
      map.set(el.dataset.sortableId, el);
    }
  }
  return map;
}

function clearItemMotion(el: HTMLElement) {
  el.style.transition = '';
  el.style.transform = '';
  el.style.willChange = '';
}

export const SortableGroup: React.FC<SortableGroupProps> = ({
  scope,
  order: controlledOrder,
  onReorder,
  className = '',
  hapticsEnabled = true,
  children,
}) => {
  const groupId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const controlled = controlledOrder !== undefined;

  const [storedOrder, setStoredOrder] = useState<string[]>(() =>
    scope ? loadCardOrder(scope) : []
  );
  const loadedScopeRef = useRef(scope);
  useLayoutEffect(() => {
    if (loadedScopeRef.current === scope) return;
    loadedScopeRef.current = scope;
    setStoredOrder(scope ? loadCardOrder(scope) : []);
  }, [scope]);

  useEffect(() => {
    if (controlled || !scope || typeof window === 'undefined') return;
    const onReset = () => setStoredOrder([]);
    window.addEventListener(CARD_ORDER_RESET_EVENT, onReset);
    return () => window.removeEventListener(CARD_ORDER_RESET_EVENT, onReset);
  }, [controlled, scope]);

  const [registeredIds, setRegisteredIds] = useState<string[]>([]);

  const fullOrder = controlled ? controlledOrder : storedOrder;
  const effectiveVisible = useMemo(
    () => mergeOrder(registeredIds, fullOrder),
    [registeredIds, fullOrder]
  );

  const effectiveVisibleRef = useRef<string[]>(effectiveVisible);
  effectiveVisibleRef.current = effectiveVisible;
  const fullOrderRef = useRef<string[]>(fullOrder);
  fullOrderRef.current = fullOrder;
  const hapticsRef = useRef(hapticsEnabled);
  hapticsRef.current = hapticsEnabled;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const controlledRef = useRef(controlled);
  controlledRef.current = controlled;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const suppressClickRef = useRef(false);
  const dragRef = useRef<DragState | null>(null);
  const cloneRef = useRef<HTMLElement | null>(null);
  const cleanupTimerRef = useRef<number | null>(null);
  const prevTouchActionRef = useRef('');

  const registerItem = useCallback((id: string) => {
    setRegisteredIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    return () => {
      setRegisteredIds((prev) => prev.filter((existing) => existing !== id));
    };
  }, []);

  const applyVisibleOrder = useCallback((nextVisible: string[]) => {
    const currentVisible = effectiveVisibleRef.current;
    const base = fullOrderRef.current;
    const nextFull = replaceVisibleOrder(base, currentVisible, nextVisible);
    effectiveVisibleRef.current = nextVisible;
    fullOrderRef.current = nextFull;
    if (controlledRef.current) {
      onReorderRef.current?.(nextFull);
    } else {
      setStoredOrder(nextFull);
      const currentScope = scopeRef.current;
      if (currentScope) saveCardOrder(currentScope, nextFull);
    }
  }, []);

  const clearAllItemStyles = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    for (const el of getDirectItems(container).values()) {
      clearItemMotion(el);
      el.style.opacity = '';
      el.style.filter = '';
      el.style.outline = '';
      el.style.outlineOffset = '';
      el.style.borderRadius = '';
    }
  }, []);

  const cancelPendingCleanup = useCallback(() => {
    if (cleanupTimerRef.current !== null) {
      window.clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }
    if (cloneRef.current) {
      cloneRef.current.remove();
      cloneRef.current = null;
    }
    clearAllItemStyles();
  }, [clearAllItemStyles]);

  const updateClonePosition = useCallback((dragged: DragState) => {
    const clone = cloneRef.current;
    if (!clone) return;
    const dy = dragged.pointerY - dragged.startY;
    clone.style.transform = `translate3d(0px, ${dy}px, 0px) scale(1.02)`;
  }, []);

  /**
   * Reorders the live DOM during a drag and animates every displaced card with a FLIP
   * transition so siblings glide into their new slots instead of snapping. React state
   * is only committed once when the pointer is released.
   */
  const reorderDuringDrag = useCallback(
    (dragged: DragState, nextVisible: string[]) => {
      const container = containerRef.current;
      if (!container) return;
      const elById = getDirectItems(container);
      const previousVisible = dragged.visualOrder;

      // 1. Snapshot where every card currently appears (including mid-flight transforms).
      const oldRects = new Map<string, DOMRect>();
      for (const id of previousVisible) {
        const el = elById.get(id);
        if (el) oldRects.set(id, el.getBoundingClientRect());
      }

      // 2. Clear old transforms and apply the new order directly so React doesn't
      //    re-render on every pointer crossing.
      for (const id of previousVisible) {
        const el = elById.get(id);
        if (el) {
          el.style.transition = 'none';
          el.style.transform = '';
        }
      }
      nextVisible.forEach((id, idx) => {
        const el = elById.get(id);
        if (el) el.style.order = String(idx);
      });

      // 3. Measure the new layout positions (untransformed) for midpoint hit-testing.
      const newRects = new Map<string, { top: number; height: number }>();
      for (const id of nextVisible) {
        const el = elById.get(id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        newRects.set(id, { top: rect.top, height: rect.height });
      }
      dragged.layoutRects = newRects;
      dragged.visualOrder = nextVisible;

      // 4. Invert each displaced card back to its old visual position...
      let anyInverted = false;
      for (const id of nextVisible) {
        const el = elById.get(id);
        const oldRect = oldRects.get(id);
        const newRect = newRects.get(id);
        if (!el || !oldRect || !newRect) continue;
        const delta = oldRect.top - newRect.top;
        if (Math.abs(delta) > 0.5) {
          el.style.transition = 'none';
          el.style.transform = `translateY(${delta}px)`;
          el.style.willChange = 'transform';
          anyInverted = true;
        }
      }

      // 5. ...then play them smoothly to their new slots.
      if (anyInverted) {
        void container.offsetHeight;
        for (const id of nextVisible) {
          const el = elById.get(id);
          if (!el || !el.style.transform) continue;
          el.style.transition = `transform ${FLIP_MS}ms cubic-bezier(0.22, 0.85, 0.32, 1)`;
          el.style.transform = 'translateY(0px)';
        }
      }

      updateClonePosition(dragged);
    },
    [updateClonePosition]
  );

  const evaluateDrag = useCallback(() => {
    const dragged = dragRef.current;
    const container = containerRef.current;
    if (!dragged || !container) return;

    const elById = getDirectItems(container);
    const currentVisible = dragged.visualOrder.filter((id) => elById.has(id));
    if (!currentVisible.includes(dragged.id)) return;
    const siblings = currentVisible.filter((id) => id !== dragged.id);

    // Hit-test using the dragged card's visual center (not the pointer, which sits on the
    // top grip handle). This makes swapping symmetric and responsive in both directions:
    // moving a card by ~one slot height hands off the slot to its neighbor, just like
    // rearranging icons on a home screen.
    const centerY = dragged.pointerY + dragged.centerOffset;

    let insertAt = siblings.length;
    for (let i = 0; i < siblings.length; i++) {
      const rect = dragged.layoutRects.get(siblings[i]);
      if (!rect) continue;
      if (centerY < rect.top + rect.height / 2) {
        insertAt = i;
        break;
      }
    }

    const nextVisible = siblings.slice();
    nextVisible.splice(insertAt, 0, dragged.id);
    if (nextVisible.join('\u0000') !== currentVisible.join('\u0000')) {
      reorderDuringDrag(dragged, nextVisible);
      triggerHaptic(5, hapticsRef.current);
    }
  }, [reorderDuringDrag]);

  const evaluateDragRef = useRef(evaluateDrag);
  evaluateDragRef.current = evaluateDrag;

  const endDrag = useCallback(() => {
    const dragged = dragRef.current;
    if (!dragged) return;
    dragRef.current = null;
    cancelAnimationFrame(dragged.raf);
    dragged.cleanup();
    document.body.style.userSelect = '';
    document.documentElement.style.touchAction = prevTouchActionRef.current;

    if (dragged.visualOrder.join('\u0000') !== effectiveVisibleRef.current.join('\u0000')) {
      applyVisibleOrder(dragged.visualOrder);
    }

    triggerHaptic(8, hapticsRef.current);
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 90);

    const clone = cloneRef.current;
    cloneRef.current = null;
    const container = containerRef.current;

    const finish = () => {
      if (cleanupTimerRef.current !== null) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }
      if (clone && clone.isConnected) clone.remove();
      clearAllItemStyles();
    };

    if (clone && container) {
      const target = dragged.layoutRects.get(dragged.id);
      const targetTop = target?.top ?? dragged.initialTop;
      const finalDy = targetTop - dragged.initialTop;
      // Flush the current pointer position before starting the settle transition.
      void clone.offsetHeight;
      clone.style.transition = `transform ${SETTLE_MS}ms cubic-bezier(0.2, 0.8, 0.25, 1)`;
      clone.style.transform = `translate3d(0px, ${finalDy}px, 0px) scale(1)`;
      cleanupTimerRef.current = window.setTimeout(finish, CLEANUP_MS);
    } else {
      finish();
    }
  }, [applyVisibleOrder, clearAllItemStyles]);

  const endDragRef = useRef(endDrag);
  endDragRef.current = endDrag;

  useEffect(() => {
    return () => {
      const dragged = dragRef.current;
      if (dragged) {
        cancelAnimationFrame(dragged.raf);
        dragged.cleanup();
        document.body.style.userSelect = '';
        document.documentElement.style.touchAction = prevTouchActionRef.current;
      }
      if (cleanupTimerRef.current !== null) {
        window.clearTimeout(cleanupTimerRef.current);
      }
      if (cloneRef.current) {
        cloneRef.current.remove();
        cloneRef.current = null;
      }
    };
  }, []);

  // If React re-renders while a drag is active (e.g. rest timer or queue updates),
  // reassert the live visual order so siblings never jump back mid-drag.
  useLayoutEffect(() => {
    const dragged = dragRef.current;
    const container = containerRef.current;
    if (!dragged || !container) return;
    const elById = getDirectItems(container);
    dragged.visualOrder.forEach((id, idx) => {
      const el = elById.get(id);
      if (el) el.style.order = String(idx);
    });
  });

  const startDrag = useCallback(
    (id: string, clientY: number) => {
      if (dragRef.current) return;
      const container = containerRef.current;
      if (!container) return;
      const elById = getDirectItems(container);
      const visible = effectiveVisibleRef.current.filter((visibleId) =>
        elById.has(visibleId)
      );
      if (visible.length < 2 || !visible.includes(id)) return;
      const activeEl = elById.get(id);
      if (!activeEl) return;

      cancelPendingCleanup();
      suppressClickRef.current = true;

      const activeRect = activeEl.getBoundingClientRect();
      const clone = activeEl.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[data-sortable-handle]').forEach((node) => node.remove());
      clone.removeAttribute('data-sortable-item');
      clone.removeAttribute('data-sortable-id');
      clone.removeAttribute('data-sortable-group');
      clone.style.position = 'fixed';
      clone.style.left = `${activeRect.left}px`;
      clone.style.top = `${activeRect.top}px`;
      clone.style.width = `${activeRect.width}px`;
      clone.style.height = `${activeRect.height}px`;
      clone.style.margin = '0';
      clone.style.pointerEvents = 'none';
      clone.style.zIndex = '9999';
      clone.style.order = '0';
      clone.style.transform = 'translate3d(0px, 0px, 0px) scale(1.02)';
      clone.style.transformOrigin = 'center top';
      clone.style.transition = 'none';
      clone.style.willChange = 'transform';
      clone.style.borderRadius = '16px';
      clone.style.outline = '2px solid rgba(16, 185, 129, 0.55)';
      clone.style.outlineOffset = '2px';
      clone.style.boxShadow = '0 26px 50px -14px rgba(0, 0, 0, 0.85)';
      clone.setAttribute('aria-hidden', 'true');
      document.body.appendChild(clone);
      cloneRef.current = clone;

      // Turn the original card into a subtle placeholder slot.
      activeEl.style.transition = 'opacity 120ms ease, filter 120ms ease';
      activeEl.style.opacity = '0.18';
      activeEl.style.filter = 'grayscale(0.6)';
      activeEl.style.outline = '2px dashed rgba(113, 113, 122, 0.55)';
      activeEl.style.outlineOffset = '3px';
      activeEl.style.borderRadius = '16px';

      const layoutRects = new Map<string, { top: number; height: number }>();
      for (const visibleId of visible) {
        const el = elById.get(visibleId);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        layoutRects.set(visibleId, { top: rect.top, height: rect.height });
      }

      triggerHaptic(12, hapticsRef.current);

      const onPointerMove = (event: PointerEvent) => {
        const dragged = dragRef.current;
        if (!dragged) return;
        dragged.pointerY = event.clientY;
        updateClonePosition(dragged);
        evaluateDragRef.current();
      };
      const onPointerEnd = () => endDragRef.current();
      const preventTouchScroll = (event: TouchEvent) => {
        if (event.cancelable) event.preventDefault();
      };

      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerup', onPointerEnd);
      window.addEventListener('pointercancel', onPointerEnd);
      window.addEventListener('blur', onPointerEnd);
      document.addEventListener('touchmove', preventTouchScroll, { passive: false });

      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
        window.removeEventListener('blur', onPointerEnd);
        document.removeEventListener('touchmove', preventTouchScroll);
      };

      const tick = () => {
        const dragged = dragRef.current;
        if (!dragged) return;
        const scrollEl = containerRef.current?.closest('.app-scroll') as HTMLElement | null;
        if (scrollEl) {
          const rect = scrollEl.getBoundingClientRect();
          const edge = 96;
          let delta = 0;
          if (dragged.pointerY < rect.top + edge) {
            delta = -Math.min(18, Math.ceil((rect.top + edge - dragged.pointerY) / 4));
          } else if (dragged.pointerY > rect.bottom - edge) {
            delta = Math.min(18, Math.ceil((dragged.pointerY - (rect.bottom - edge)) / 4));
          }
          if (delta !== 0) {
            const previous = scrollEl.scrollTop;
            scrollEl.scrollTop += delta;
            const actual = scrollEl.scrollTop - previous;
            if (actual !== 0) {
              // Scrolling shifts every layout rect by -actual; keep hit-testing in sync.
              dragged.layoutRects.forEach((value, key) => {
                dragged.layoutRects.set(key, { ...value, top: value.top - actual });
              });
              evaluateDragRef.current();
            }
          }
        }
        dragged.raf = requestAnimationFrame(tick);
      };

      prevTouchActionRef.current = document.documentElement.style.touchAction;
      document.documentElement.style.touchAction = 'none';

      dragRef.current = {
        id,
        startY: clientY,
        initialTop: activeRect.top,
        centerOffset: activeRect.top + activeRect.height / 2 - clientY,
        pointerY: clientY,
        raf: requestAnimationFrame(tick),
        visualOrder: visible,
        layoutRects,
        cleanup,
      };
      document.body.style.userSelect = 'none';
    },
    [cancelPendingCleanup, updateClonePosition]
  );

  const filterClickBubble = useCallback((event: React.MouseEvent) => {
    if (!suppressClickRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClickRef.current = false;
  }, []);

  const moveBy = useCallback(
    (id: string, direction: 'up' | 'down') => {
      const nextVisible = moveIdInOrder(effectiveVisibleRef.current, id, direction);
      if (nextVisible === effectiveVisibleRef.current) return;
      applyVisibleOrder(nextVisible);
      triggerHaptic(8, hapticsRef.current);
    },
    [applyVisibleOrder]
  );

  const rankMap = useMemo(() => {
    const map = new Map<string, number>();
    effectiveVisible.forEach((id, idx) => map.set(id, idx));
    return map;
  }, [effectiveVisible]);

  const getRank = useCallback(
    (id: string) => {
      const rank = rankMap.get(id);
      return rank === undefined ? 999 : rank;
    },
    [rankMap]
  );

  const contextValue = useMemo<SortableGroupContextValue>(
    () => ({
      groupId,
      hapticsEnabled,
      getRank,
      registerItem,
      startDrag,
      moveBy,
    }),
    [groupId, hapticsEnabled, getRank, registerItem, startDrag, moveBy]
  );

  return (
    <SortableGroupContext.Provider value={contextValue}>
      <div
        ref={containerRef}
        className={`flex flex-col ${className}`}
        onClickCapture={filterClickBubble}
      >
        {children}
      </div>
    </SortableGroupContext.Provider>
  );
};

export interface SortableItemProps {
  id: string;
  children: React.ReactNode;
  /** Disable the grip + long-press when an item should stay fixed. */
  disabled?: boolean;
  className?: string;
}

export const SortableItem: React.FC<SortableItemProps> = ({
  id,
  children,
  disabled = false,
  className = '',
}) => {
  const ctx = useContext(SortableGroupContext);
  const registerItem = ctx?.registerItem;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const pressTimerRef = useRef<number | null>(null);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    if (!registerItem || disabled) return;
    return registerItem(id);
  }, [registerItem, id, disabled]);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    };
  }, []);

  if (!ctx) {
    return <div className={className}>{children}</div>;
  }

  const clearPress = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pressStartRef.current = null;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-sortable-handle]')) return;
    const closestItem = target.closest('[data-sortable-item]');
    if (closestItem && closestItem !== wrapperRef.current) return;
    if (
      target.closest(
        'button, a, input, textarea, select, label, [role="button"], [data-no-drag]'
      )
    ) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    clearPress();
    pressStartRef.current = { x: event.clientX, y: event.clientY };
    if (event.pointerType === 'mouse') {
      // Desktop: click-and-drag the card body directly, no long-press wait.
      pressTimerRef.current = null;
      return;
    }
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      const start = pressStartRef.current;
      if (!start) return;
      pressStartRef.current = null;
      ctx.startDrag(id, start.y);
    }, 300);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pressStartRef.current;
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) {
      if (event.pointerType === 'mouse') {
        if (pressTimerRef.current !== null) {
          window.clearTimeout(pressTimerRef.current);
          pressTimerRef.current = null;
        }
        pressStartRef.current = null;
        ctx.startDrag(id, event.clientY);
      } else {
        clearPress();
      }
    }
  };

  return (
    <div
      ref={wrapperRef}
      data-sortable-group={ctx.groupId}
      data-sortable-item="true"
      data-sortable-id={id}
      style={{ order: ctx.getRank(id) }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onPointerLeave={clearPress}
      className={`relative ${className}`}
    >
      {!disabled && (
        <button
          type="button"
          data-sortable-handle
          aria-label="Hold and drag to reorder card"
          title="Hold and drag to reorder · Arrow keys to nudge"
          onPointerDown={(event) => {
            if (event.pointerType === 'mouse' && event.button !== 0) return;
            event.stopPropagation();
            ctx.startDrag(id, event.clientY);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              event.stopPropagation();
              ctx.moveBy(id, event.key === 'ArrowUp' ? 'up' : 'down');
            }
          }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          className="absolute -top-2 left-1/2 z-20 flex h-[18px] w-10 -translate-x-1/2 touch-none items-center justify-center rounded-full border border-zinc-700/90 bg-zinc-900/95 text-zinc-500 shadow-md shadow-black/40 transition hover:border-emerald-500/50 hover:text-emerald-300 active:scale-95"
        >
          <GripHorizontal className="h-3 w-3" strokeWidth={2.5} />
        </button>
      )}
      {children}
    </div>
  );
};
