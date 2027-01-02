const STORAGE_PREFIX = 'liftlog_card_order_v1_';

/**
 * Merges a persisted ordering with the currently mounted card ids.
 * Stored ids that are still mounted keep their saved relative order; new ids are
 * inserted at their default (mount) position so fresh cards don't all jump to the end.
 */
export function mergeOrder(defaultIds: string[], storedIds: string[]): string[] {
  const defaultSet = new Set(defaultIds);
  const result = storedIds.filter((id) => defaultSet.has(id));
  for (let i = 0; i < defaultIds.length; i++) {
    const id = defaultIds[i];
    if (!result.includes(id)) {
      result.splice(Math.min(i, result.length), 0, id);
    }
  }
  return result;
}

/**
 * Applies a new ordering of the visible ids inside a complete order list,
 * leaving slots occupied by hidden/unmounted cards untouched.
 */
export function replaceVisibleOrder(
  fullOrder: string[],
  visibleIds: string[],
  nextVisibleIds: string[]
): string[] {
  const visibleSet = new Set(visibleIds);
  const base = fullOrder.slice();
  for (const id of visibleIds) {
    if (!base.includes(id)) base.push(id);
  }
  let cursor = 0;
  const result: string[] = [];
  for (const id of base) {
    if (visibleSet.has(id)) {
      result.push(nextVisibleIds[cursor] ?? id);
      cursor++;
    } else {
      result.push(id);
    }
  }
  for (; cursor < nextVisibleIds.length; cursor++) {
    const id = nextVisibleIds[cursor];
    if (!result.includes(id)) result.push(id);
  }
  return result;
}

/** Moves an id one slot up or down within a visible id list. */
export function moveIdInOrder(
  visibleIds: string[],
  id: string,
  direction: 'up' | 'down'
): string[] {
  const idx = visibleIds.indexOf(id);
  if (idx === -1) return visibleIds;
  const target = direction === 'up' ? idx - 1 : idx + 1;
  if (target < 0 || target >= visibleIds.length) return visibleIds;
  const next = visibleIds.slice();
  next[idx] = next[target];
  next[target] = id;
  return next;
}

export function loadCardOrder(scope: string): string[] {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${scope}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

export function saveCardOrder(scope: string, ids: string[]): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${scope}`, JSON.stringify(ids));
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}

export const CARD_ORDER_RESET_EVENT = 'liftlog:card-order-reset';

export function clearCardOrder(scope: string): void {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${scope}`);
  } catch {
    // Ignore storage errors
  }
}

export function clearAllCardOrders(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      localStorage.removeItem(key);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CARD_ORDER_RESET_EVENT));
    }
  } catch {
    // Ignore storage errors
  }
}
