const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function toDate(value: string | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formats a date in UTC with a fixed locale so SSR and client HTML always match. */
export function formatDateUtc(value: string | Date): string {
  const date = toDate(value);
  if (!date) return '—';
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = MONTHS[date.getUTCMonth()] ?? '';
  return `${day} ${month} ${date.getUTCFullYear()}`;
}

/** Formats a timestamp in UTC with a fixed locale so SSR and client HTML always match. */
export function formatDateTimeUtc(value: string | Date): string {
  const date = toDate(value);
  if (!date) return '—';
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${formatDateUtc(date)} · ${hours}:${minutes} UTC`;
}
