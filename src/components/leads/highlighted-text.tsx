// A post's text with the evidence quotes highlighted (the splitting is in splitByQuotes).

import { splitByQuotes } from "@/lib/utils/highlight";

export function HighlightedText({ text, quotes }: { text: string; quotes: string[] }) {
  return splitByQuotes(text, quotes).map((run, i) =>
    run.marked ? (
      <mark key={i} className="rounded-sm bg-highlight px-0.5 text-ink">
        {run.text}
      </mark>
    ) : (
      <span key={i}>{run.text}</span>
    ),
  );
}
