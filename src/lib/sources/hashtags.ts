// Mastodon can only be searched by hashtag without a login, so each query becomes hashtags.
//
// Imported by scripts/record-mastodon-fixtures.mts, which runs in plain Node. That is why this
// file uses a relative import with a .ts extension instead of the "@/..." alias.

import { SIGNAL_TYPES } from "../../config/signals.ts";

const loose = (text: string) => text.toLowerCase().replace(/["“”]/g, "").replace(/\s+/g, " ").trim();
const asTag = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}_]/gu, "");

/**
 * The hashtags to read for one query, at most `max`:
 * - "#newhome" or "newborn": that tag.
 * - a phrase from the taxonomy's phrase bank ("got the keys"): that event type's hashtags.
 * - any other phrase ("first time home buyer"): its words joined (#firsttimehomebuyer).
 */
export function hashtagsForQuery(query: string, max: number): string[] {
  const text = loose(query);
  if (!text) return [];
  if (text.startsWith("#") || !text.includes(" ")) return [asTag(text)].filter(Boolean);

  const type = SIGNAL_TYPES.find((t) => (t.phrases as readonly string[]).some((p) => loose(p) === text));
  if (type && type.hashtags.length > 0) return type.hashtags.slice(0, max);
  return [asTag(text)].filter(Boolean);
}
