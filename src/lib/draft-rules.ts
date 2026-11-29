// The rules every draft must follow, as pure functions (no LLM, no database), so the
// draft writer, the Server Actions and the browser's edit box all check the same things.

import { toneConfig } from "@/config/tone";

/** DRAFT_SIGNOFF if set, else the reviewer's name. Always names the company (D5). */
export function signOff(reviewer: string, configured: string | undefined): string {
  const name = configured?.trim() || reviewer.trim();
  return name.toLowerCase().includes(toneConfig.companyName.toLowerCase())
    ? name
    : `${name} from ${toneConfig.companyName}`;
}

export function withSignOff(text: string, signoff: string): string {
  return `${text.trim()}\n— ${signoff}`;
}

/** The hard rules a draft must pass, checked in code. Returns the broken ones, in words. */
export function checkDraft(text: string, maxLength: number): string[] {
  const problems: string[] = [];
  if (text.length > maxLength) problems.push(`it is ${text.length} characters, the limit is ${maxLength}`);
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|app)\b/i.test(text)) problems.push("it contains a link");
  if (/(^|\s)#\w/.test(text)) problems.push("it contains a hashtag");
  const banned = toneConfig.bannedWords.filter((word) => new RegExp(`\\b${word}\\b`, "i").test(text));
  if (banned.length > 0) problems.push(`it mentions ${banned.map((w) => `"${w}"`).join(", ")}`);
  return problems;
}

/** An edited draft must still say who the sender works for (D5). */
export function namesCompany(text: string): boolean {
  return text.toLowerCase().includes(toneConfig.companyName.toLowerCase());
}
