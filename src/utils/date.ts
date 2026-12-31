export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function toLocalISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTodayISO(): string {
  return toLocalISO(new Date());
}

export function parseLocalIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  if (y && m && d) {
    return new Date(y, m - 1, d);
  }
  return new Date();
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const dt = parseLocalIso(iso);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalISO(dt);
}

export function formatHeaderDate(date = new Date()): string {
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function formatShortDay(iso: string): string {
  const dt = parseLocalIso(iso);
  return dt.toLocaleDateString(undefined, { weekday: 'short' });
}

export function formatShortRange(startIso: string, endIso: string): string {
  const fmt = (iso: string) =>
    parseLocalIso(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  return `${fmt(startIso)} – ${fmt(endIso)}`;
}

export function formatDayHeading(iso: string, todayIso: string): string {
  const dt = parseLocalIso(iso);
  const formatted = dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  if (iso === todayIso) return `Today · ${formatted}`;
  if (iso === shiftIsoDate(todayIso, -1)) return `Yesterday · ${formatted}`;
  return formatted;
}

export function formatDateBarLabel(
  iso: string,
  todayIso: string
): { prefix: string; dateText: string } {
  const dt = parseLocalIso(iso);
  const dateText = dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  if (iso === todayIso) {
    return { prefix: 'Today', dateText };
  }
  if (iso === shiftIsoDate(todayIso, -1)) {
    return { prefix: 'Yesterday', dateText };
  }
  return { prefix: 'Day Log', dateText };
}

export function buildWeekStripDates(selectedIso: string, todayIso: string): string[] {
  let endIso = todayIso;
  const sixDaysAgo = shiftIsoDate(todayIso, -6);
  if (selectedIso < sixDaysAgo) {
    const plusThree = shiftIsoDate(selectedIso, 3);
    endIso = plusThree > todayIso ? todayIso : plusThree;
  }
  const list: string[] = [];
  for (let i = 6; i >= 0; i--) {
    list.push(shiftIsoDate(endIso, -i));
  }
  return list;
}
