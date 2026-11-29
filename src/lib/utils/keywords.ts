// Parse what the user typed in the "Find new leads" box.

/** Keywords are comma- or newline-separated. Quotes are kept: "got the keys" is a phrase search. */
export function splitKeywords(input: string): string[] {
  return input
    .split(/[,\n]/)
    .map((keyword) => keyword.trim())
    .filter(Boolean);
}
