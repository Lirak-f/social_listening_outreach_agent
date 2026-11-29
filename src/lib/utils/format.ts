// Formatters for dates, counts and names in the UI.
// No hooks and no server-only imports, so Server and Client Components can both use them.

// Server time is UTC on Vercel, so dates are shown in UTC to look the same everywhere.
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const relativeFormat = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "29 Nov 2026, 14:05 UTC" */
export function formatDate(date: Date | string): string {
  return `${dateTimeFormat.format(new Date(date))} UTC`;
}

/** "just now", "3 hours ago", "yesterday", "5 days ago", then "12 Oct" after two weeks. */
export function formatRelativeDate(date: Date | string, now: Date = new Date()): string {
  const seconds = (new Date(date).getTime() - now.getTime()) / 1000;
  const minutes = seconds / 60;
  const hours = minutes / 60;
  const days = hours / 24;
  if (Math.abs(minutes) < 1) return "just now";
  if (Math.abs(hours) < 1) return relativeFormat.format(Math.round(minutes), "minute");
  if (Math.abs(days) < 1) return relativeFormat.format(Math.round(hours), "hour");
  if (Math.abs(days) < 14) return relativeFormat.format(Math.round(days), "day");
  return dayFormat.format(new Date(date));
}

/** "1 post", "3 posts", "1 person", "2 people" (pass the plural when it is not just +s). */
export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Up to two initials for an avatar: "Jane Doe" -> "JD", "arta" -> "AR".
 * Only letters and digits count, so emoji and symbols in display names are skipped.
 */
export function initials(name: string): string {
  const words = name
    .split(/[\s._-]+/)
    .map((word) => [...word].filter((char) => /[\p{L}\p{N}]/u.test(char)))
    .filter((chars) => chars.length > 0);
  if (words.length === 0) return "?";
  const letters = words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2).join("");
  return letters.toUpperCase();
}
