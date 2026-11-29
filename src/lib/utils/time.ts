// Date arithmetic used across the pipeline. Plain milliseconds, no date library.

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The moment `days` days before `date`. */
export function daysBefore(date: Date, days: number): Date {
  return new Date(date.getTime() - days * DAY_MS);
}

/** How many days lie between `from` and `to` (a fraction, never negative). */
export function daysBetween(from: Date, to: Date): number {
  return Math.max(0, (to.getTime() - from.getTime()) / DAY_MS);
}
