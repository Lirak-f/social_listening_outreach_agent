// Split a post's text into marked and unmarked runs, so the evidence quotes can be highlighted.

export interface TextRun {
  text: string;
  marked: boolean;
}

/** Quotes are exact substrings of the text (D13). A quote that is not found is ignored. */
export function splitByQuotes(text: string, quotes: string[]): TextRun[] {
  // Mark every character covered by a quote, then join neighbours with the same mark.
  const marked = new Array<boolean>(text.length).fill(false);
  for (const quote of quotes) {
    const at = quote ? text.indexOf(quote) : -1;
    if (at !== -1) marked.fill(true, at, at + quote.length);
  }
  const runs: TextRun[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = runs[runs.length - 1];
    if (last && last.marked === marked[i]) last.text += text[i];
    else runs.push({ text: text[i], marked: marked[i] });
  }
  return runs;
}
