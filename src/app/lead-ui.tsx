// Small display pieces shared by the lead list, the lead detail page and "Fetch fresh".
// No hooks and no server-only imports, so both Server and Client Components can use them.

import type { ScoreBreakdown } from "@/lib/pipeline/score";

// Server time is UTC on Vercel, so dates are shown in UTC to look the same everywhere.
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function formatDate(date: Date | string): string {
  return `${dateFormat.format(new Date(date))} UTC`;
}

const BADGE_STYLES = {
  recorded: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  sensitive: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  dnc: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
  neutral: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
};

export function Badge({ kind, children }: { kind: keyof typeof BADGE_STYLES; children: React.ReactNode }) {
  return <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${BADGE_STYLES[kind]}`}>{children}</span>;
}

/** The post text with each evidence quote marked. Quotes are exact substrings (D13). */
export function Highlighted({ text, quotes }: { text: string; quotes: string[] }) {
  // Mark every character covered by a quote, then render runs of marked and unmarked text.
  const marked = new Array<boolean>(text.length).fill(false);
  for (const quote of quotes) {
    const at = text.indexOf(quote);
    if (at !== -1) marked.fill(true, at, at + quote.length);
  }
  const parts: { text: string; marked: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.marked === marked[i]) last.text += text[i];
    else parts.push({ text: text[i], marked: marked[i] });
  }
  return parts.map((part, i) =>
    part.marked ? (
      <mark key={i} className="rounded bg-yellow-200 px-0.5 dark:bg-yellow-800 dark:text-yellow-50">
        {part.text}
      </mark>
    ) : (
      <span key={i}>{part.text}</span>
    ),
  );
}

/** One signal's score as the product of its factors (ARCHITECTURE.md section 6). */
export function BreakdownFormula({ breakdown: b, subject }: { breakdown: ScoreBreakdown; subject: string }) {
  return (
    <span className="font-mono">
      tier {b.tierWeight} × event {b.eventWeight} × confidence {b.confidence} × recency {b.recency.toFixed(2)} ×
      subject ({subject}) {b.subjectFactor} = {b.score.toFixed(3)}
    </span>
  );
}
