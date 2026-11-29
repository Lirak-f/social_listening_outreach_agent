// Pre-filter rules: cheap checks that drop obvious noise before any LLM call.
// See src/lib/pipeline/prefilter.ts for how they are applied.
//
// Keep these conservative. A post dropped here is never seen by the LLM or a reviewer,
// so a wrong drop is a lost lead nobody notices. When in doubt, let the LLM decide.

export const prefilterConfig = {
  // Posts with fewer letters than this (after removing links, @mentions and hashtags)
  // are too short to say anything about the author's life. "Got the keys?" has 10.
  minLetters: 15,

  // English uses the Latin alphabet. If less than this share of the letters are Latin,
  // the post is in another language. We check the text, not the declared language:
  // Bluesky tags come from the author's app settings and are often wrong (an English post
  // tagged "fr" is in the fixtures). Other Latin-alphabet languages are left to the LLM.
  minLatinShare: 0.5,

  // More hashtags than this reads as promotion, not a personal update.
  maxHashtags: 6,

  // Phrases typical of ads, shops, news feeds and music bots. Matched case-insensitively.
  // Each one should be something a person sharing their own news would almost never write.
  noisePatterns: [
    /#nowplaying\b/i,
    /\bnow playing\b/i,
    /\blink in (my )?bio\b/i,
    /\bshop now\b/i,
    /\buse (promo )?code\b/i,
    /\b\d{1,2}% off\b/i,
    /\bNMLS\b/, // US mortgage broker licence number in ads
    /\bAI summary from\b/i,
    /\bwatch and wager\b/i,
    /^breaking:/i,
    /#(news|worldnews|ad|sponsored|giveaway)\b/i,
  ],
};
