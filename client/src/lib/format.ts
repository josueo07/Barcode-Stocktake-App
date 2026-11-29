const numberFormat = new Intl.NumberFormat('es-PR');
const moneyFormat = new Intl.NumberFormat('es-PR', { style: 'currency', currency: 'USD' });
const dateFormat = new Intl.DateTimeFormat('es-PR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** 1248 → "1,248". */
export function formatNumber(n: number): string {
  return numberFormat.format(n);
}

/** -400 → "-$4.00"; with sign: +$4.00. */
export function formatMoney(cents: number, { sign = false } = {}): string {
  const text = moneyFormat.format(Math.abs(cents) / 100);
  if (cents < 0) return `−${text}`;
  return sign && cents > 0 ? `+${text}` : text;
}

/** Whole percent, rounded down so 99.6% never shows as "100%" before it's done. */
export function percent(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.floor((part / whole) * 100));
}

/**
 * Reads ISO dates and SQLite's "2026-11-29 20:13:00" (UTC, no zone), which Safari
 * can't parse on its own.
 */
export function parseDate(value: string): Date {
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
  return new Date(iso);
}

export function formatDate(value: string): string {
  return dateFormat.format(parseDate(value));
}

/** "ahora", "hace 5 min", "hace 2 h", "hace 3 días". */
export function timeAgo(value: string, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - parseDate(value).getTime()) / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}

/** "+3" / "−2" / "0" for unit differences. */
export function signed(n: number): string {
  if (n > 0) return `+${formatNumber(n)}`;
  if (n < 0) return `−${formatNumber(Math.abs(n))}`;
  return '0';
}
