# Architecture

How the app is built, as it is now. Update this file when the design changes. The reasons behind each choice are in `DECISIONS.md` (D1, D2, ...).

## 1. Concepts

| Term | Meaning |
|---|---|
| **Seed** | A keyword, phrase or hashtag that tells the system where to look. Comes from the user or the taxonomy phrase bank |
| **Post** | Raw public content from a source, normalized into one shape |
| **Signal** | Evidence in a post that the *author* is in a life moment linked to an insurance need |
| **Person** | A unique author on one platform. Signals are aggregated per person |
| **Lead** | A person whose combined score passes the threshold. Shown in the review queue |
| **Draft** | A suggested reply or message for one lead. Only a human can approve it |

## 2. Pipeline

```
ingest(queries, sources, options)
  1. expandQueries      user keywords + phrase bank (+ optional LLM expansion) -> list of search queries;
                        multi-word phrases are quoted (D30)
  2. fetch              each SourceAdapter.search(query) -> NormalizedPost[]
  3. dedupe             skip (platform, externalId) already processed
  4. prefilter          cheap rules drop obvious noise before any LLM call
  5. extractSignals     LLM in batches, zod-validated structured output, at most llmConfig.maxPostsPerRun (48) posts per run
  6. persist            store only posts that have >= 1 signal with subject "self"; every other handled post
                        (no signal, or dropped by the pre-filter) gets a `processed` row; failed posts get nothing
  7. aggregate          upsert Person, recompute person score from all their stored signals
  8. (on demand) draft  "Write draft" on the lead page writes one reply to the strongest signal's post (D35)
```

In code, aggregation runs before persist, since the person grouping decides what is stored (`src/lib/pipeline/persist.ts`). Neon's HTTP driver has no interactive transactions, so people are upserted first, then posts, signals and `processed` rows go in one `db.batch()` (one transaction, post ids made in code), and finally each touched person's score is recomputed (`savePersistPlan` in `src/lib/db/queries.ts`).

- **Daily collector:** Vercel Cron calls `/api/cron/collect` at 06:00 UTC (protected by `CRON_SECRET`). It searches two event types a day in rotation and runs `ingest()` once per source: phrase-bank phrases on Bluesky, hashtags on Mastodon, at most 48 posts to the LLM in total (`src/lib/pipeline/collect.ts`, `src/config/collector.ts`, D37).
- **Fetch fresh:** the search page calls `/api/ingest` with the user's own keywords and then shows results from the database.
- **Search** itself only reads the database (filter by event type, source, below threshold), so it is instant. Scores are computed on read with today's recency (`buildLeads` in `src/lib/leads.ts`, D34).

## 3. Source adapters

Every source implements one interface. Adding a source means adding one file and registering it.

```ts
// src/lib/sources/types.ts
export type Platform = "bluesky" | "youtube" | "mastodon" | "manual"; // "manual" is unused (D39)

export interface NormalizedPost {
  platform: Platform;
  externalId: string;        // unique per platform
  url: string;               // link to the original post
  text: string;
  postedAt: Date;
  author: {
    externalId: string;
    handle: string;
    displayName?: string;
    profileUrl?: string;
    bio?: string;
  };
  lang?: string;
  raw?: unknown;             // original payload, for debugging only
}

export interface SourceAdapter {
  platform: Platform;
  search(query: string, opts: { limit: number; since?: Date }): Promise<NormalizedPost[]>;
}
```

| Adapter | Endpoint | Auth | Notes |
|---|---|---|---|
| `bluesky.ts` | `app.bsky.feed.searchPosts` | App password -> `com.atproto.server.createSession` -> bearer token; anonymous `api.bsky.app` when no password is set | `q`, `limit` up to 100, `sort=latest`. Anonymous search returns the first page only and is undocumented, so production sets an app password (D18) |
| `youtube.ts` | `search.list` (type=video) then `commentThreads.list` | API key | `search.list` costs 100 units (about 100 searches a day), `commentThreads.list` 1. 5 videos per query, newest comments first, only comments from the last 30 days. Video ids cached in memory for 6 hours. A used-up quota is reported as a rate limit (D31) |
| `mastodon.ts` | `GET /api/v1/timelines/tag/:hashtag` | None | Hashtags only: a query becomes up to 3 hashtags (`hashtags.ts`: a phrase-bank phrase gives its event type's hashtags). Each tag is read on each instance in `MASTODON_INSTANCES`, merged by the post's global `uri`. HTML stripped, content warning kept. Authors with `noindex` or `indexable: false` are skipped, and posts older than 30 days (D32) |

**Fallback (D29):** if an adapter throws or is rate-limited, `ingest()` looks in `fixtures/<platform>/` for the recording whose `query` matches (ignoring case and quotes), parses it with the adapter's `parseRecorded()`, and marks the posts `fromFixture: true`. No matching recording means no fallback: the error is shown as it is. The UI shows a "recorded data" banner and badge, and the posts are stored with `from_fixture = true`. `USE_FIXTURES=true` uses recordings only and never calls the live APIs. `next.config.ts` ships `fixtures/` with the routes that call `ingest()`.

**Limits:** cap posts per source per query (`config/sources.ts`, default 50). Respect each API's rate limits. Never retry in a tight loop.

## 4. Signal taxonomy

Lives in `src/config/signals.ts`. Draft content in `docs/SIGNAL_TAXONOMY.md`.

```ts
export interface SignalTypeConfig {
  id: string;                 // "new_baby"
  label: string;              // "New baby / pregnancy"
  weight: number;             // business weight, 0..1
  sensitive: boolean;         // gentle drafts, no product mention
  excluded?: boolean;         // e.g. health: never a lead
  phrases: string[];          // English phrase bank for search queries (English only for now, D26)
  hashtags: string[];         // for Mastodon
}
```

## 5. Signal extraction (LLM)

**Provider (D21, D23):** `src/lib/llm/client.ts` exposes one function, `completeJson(messages, schema)`. It calls the provider set in `LLM_PROVIDER` (Groq by default) and, on a 429 or a failure, the one in `LLM_FALLBACK_PROVIDER` (Gemini by default). Both offer an OpenAI-compatible chat completions endpoint, so one `fetch` call in `src/lib/llm/chat.ts` serves both, and each provider is an entry in `src/config/llm.ts` (base URL, key and model env vars). A provider without a key is skipped. On a 429 the client waits for `retry-after` once if the wait is short (60 s at most, D27), otherwise it goes straight to the fallback. Replies use JSON mode (`response_format: json_object`) and are validated with zod; a reply in the wrong shape is asked for again once. A provider with `jsonSchema: true` gets the zod schema as a strict JSON Schema instead (`z.toJSONSchema`); it is off for Groq on the free tier (D33).

One call per batch of 8 posts (`llmConfig.extractBatchSize`). Prompt lives in `src/config/prompts/extract.ts`; posts are sent with short ids (`p1`, `p2`) and the reply is `{"posts": [PostAnalysis, ...]}`. Invalid output: retry once, then skip the batch and log it. Posts of a failed batch, and posts the model left out, are returned as `failed` and not marked as processed, so the next run tries them again.

After zod, `checkSignal()` drops a signal if its type is not in the taxonomy, its type is excluded (health), the post has an `exclude` value other than `none`, its subject is `other`, its confidence is below `scoringConfig.minConfidence`, or its evidence is not in the post.

```ts
const Signal = z.object({
  type: z.string(),                                  // must match a taxonomy id
  tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  subject: z.enum(["self", "other", "unclear"]),
  timing: z.enum(["past", "current", "upcoming"]),
  evidence: z.string(),                              // exact quote from the post
  confidence: z.number().min(0).max(1),
});

const PostAnalysis = z.object({
  postId: z.string(),
  language: z.enum(["en", "other"]),             // signals from non-English posts are dropped (D26)
  exclude: z.enum(["none", "brand_or_ad", "news", "joke_or_fiction", "health", "likely_minor", "other"]),
  signals: z.array(Signal),
});
```

**Tiers (strongest first)**

1. Direct intent: asking about protection ("what happens to my kids if something happens to me?")
2. Event announced: "we just closed on our first house"
3. Event implied: "finally got the keys today", "nursery's done, 36 weeks"
4. New responsibility: "mortgage approved", "co-signed my brother's loan"

**Evidence must be a substring of the post.** Check it in code and drop signals whose evidence is not found (a guard against invented evidence). The check ignores case and curly vs straight quotes, then stores the post's own words.

## 6. Scoring

All weights live in `src/config/scoring.ts`.

```
signalScore = tierWeight[tier] * eventWeight[type] * confidence * recency(postedAt) * subjectFactor[subject]

recency(t)      = 0.5 ^ (ageDays / halfLifeDays)      // halfLifeDays default 30
subjectFactor   = { self: 1.0, unclear: 0.5, other: 0 }
tierWeight      = { 1: 1.0, 2: 0.85, 3: 0.7, 4: 0.5 }

personScore = 1 - product(1 - signalScore_i)   // over that person's signals in the window
```

- The noisy-OR combination means several signals add up, but the score never passes 1.
- Within one post, only the strongest signal of each event type counts, so one post cannot add up with itself (D23). Separate posts about the same event do add up.
- The lead threshold and the top-N size per search live in config (default top 20).
- Every score must be explainable in the UI: show each signal, its evidence, and its contribution.

## 7. Drafting (LLM)

Prompt lives in `src/config/prompts/draft.ts`. Tone rules live in `src/config/tone.ts`.

- Responds to what the person actually said. Warm, specific, human.
- No insurance pitch in a first message. No links. No pressure.
- Never hides that the sender works at Amanet. Optional sign-off from config.
- Sensitive signals: condolence or support only, no product mention.
- Fit the platform's length limit (a Bluesky post is limited to 300 characters).
- English only for now (D26).
- Generate 1 draft per lead, on a "Write draft" button. "Regenerate" is planned.
- The LLM writes only the body. `src/lib/pipeline/draft.ts` checks length, links, hashtags and banned product words, asks once more naming the broken rules, then appends the sign-off (`DRAFT_SIGNOFF`, or the reviewer's name, always with "from Amanet") (D35).

## 8. Review flow (the human in the loop)

```
Lead list (ranked) -> Lead detail (signals + evidence + post links) -> Draft
  -> Edit -> "Copy and open post" (approves the text, copies it, opens the original URL)
  -> or Do not contact, or Reject (optional reason) -> person dismissed and deleted
```

- Nothing is posted by the app. Copying is the approval: there is no separate Approve button (D43).
- Every generate, approve, edit, reject and copy is written to `audit_log` with the reviewer name; `/audit` lists it. Each cron run adds a row with its counts (actor `cron`, D40).
- A "do not contact" toggle per person, kept in `do_not_contact` so it outlives the person row; `ingest()` skips those authors before any LLM call (D36).
- Statuses: draft `pending -> approved -> actioned`, both steps in one click (the audit log keeps an approve and a copy row); person `new -> reviewing -> contacted`.

## 9. Data model (Drizzle, Postgres)

```
searches   id, query, sources[], createdBy, createdAt, lastRunAt
people     id, platform, externalId, handle, displayName, profileUrl, bio,
           score, lastSignalAt, status(new|reviewing|contacted),
           doNotContact, createdAt          unique(platform, externalId)
posts      id, personId, platform, externalId, url, text, postedAt, lang,
           fromFixture, fetchedAt, searchId?        unique(platform, externalId)
signals    id, postId, personId, type, tier, subject, timing, evidence,
           confidence, sensitive, score, createdAt
drafts     id, personId, signalId, channel(reply|message), text, editedText,
           status(pending|approved|rejected|actioned), reviewer, reviewedAt, createdAt
audit_log  id, actor, action, entityType, entityId, meta(jsonb), at
processed  platform, externalId, processedAt     // dedupe for posts with NO signal; stores no content
do_not_contact  platform, externalId, actor, createdAt   // author ids only; never deleted by retention (D36)
login_attempts  id, ipKey, at            // HMAC of the client IP, rows older than 15 minutes deleted on each attempt (D41)
```

`searches` and `posts.searchId` are in the schema but not written yet: "Fetch fresh" runs are not saved as searches.

**Retention job** (its own daily cron, `/api/cron/retention`, D28): delete posts, signals and drafts stored more than 30 days ago, and people with no remaining signals, in one `db.batch()` transaction. Dismissed people are deleted at once by the reject action, so there is no `dismissed` status. `processed` rows older than 30 days are deleted too. `do_not_contact` and `audit_log` are kept.

## 10. Auth

- One shared password in `APP_PASSWORD`. A login page sets a signed, httpOnly cookie (HMAC with `SESSION_SECRET`, 7 days). `src/proxy.ts` (Next.js 16's name for middleware) protects every route except `/login` and `/api/cron/*`. Pages redirect to the login, API routes answer 401, and every Server Action checks the session again.
- The login form also asks for the reviewer's name, which is stored in the cookie and written to the audit log.
- Rate limit (D41): more than 10 attempts from one IP in 15 minutes are refused without checking the password. Settings in `src/config/login.ts`.
- Cron routes skip the login and check `Authorization: Bearer <CRON_SECRET>` instead (D28).

## 11. Folder layout

```
src/
  app/
    (auth)/login/            login page, form and Server Actions (login, logout)
    (app)/layout.tsx         header + page column for every logged-in page (route group, no URL part)
    (app)/page.tsx           search + lead list
    (app)/loading.tsx, error.tsx   loading and error states
    (app)/leads/[id]/        lead detail + draft review (actions.ts, review-controls.tsx, not-found.tsx)
    (app)/audit/page.tsx     audit log
    api/ingest/route.ts      "Fetch fresh"
    api/cron/run-cron-job.ts what both cron routes share: secret check, logging, /audit row
    api/cron/collect/route.ts, api/cron/retention/route.ts
  components/
    ui/        the design system (D42): button, badge, card, field, notice, empty-state, avatar,
               page-header, skeleton, icons. Colors are tokens in app/globals.css
    layout/    app-header.tsx, nav-link.tsx
    leads/     lead-list, strength-badge, lead-flags, highlighted-text, filter-bar,
               lead-empty-state, fetch-fresh ("Find new leads"), ingest-summary
  lib/
    sources/   types.ts, bluesky.ts, youtube.ts, mastodon.ts, hashtags.ts, fixtures.ts, index.ts
    pipeline/  ingest.ts, expand.ts, prefilter.ts, extract.ts, aggregate.ts, score.ts, draft.ts, retention.ts, collect.ts
    llm/       client.ts, chat.ts
    db/        schema.ts, client.ts, queries/ (one file per concern, index.ts re-exports)
    utils/     small pure helpers: time, errors, collections (groupBy, countBy), cn, format
               (dates, plurals, initials), labels, highlight, keywords, http, audit
    leads.ts   group stored signals into scored leads for the UI
    draft-rules.ts  sign-off and draft checks, shared by server and browser
    auth.ts    session tokens, password and cron checks, login rate-limit key (no Next.js imports)
    session.ts the session cookie, for Server Components and actions
  proxy.ts     the login gate in front of every request
  config/
    signals.ts, scoring.ts, sources.ts, prefilter.ts, retention.ts, tone.ts, llm.ts, collector.ts, login.ts
    prompts/extract.ts, prompts/draft.ts
fixtures/      recorded API responses per platform
eval/          labeled-posts.json, metrics.ts, run-eval.eval.ts (own Vitest config)
scripts/       record-*-fixtures.mts, pseudonymized recording per source
drizzle/       SQL migrations 0000 to 0002
tests/
```

## 12. Evaluation

- `eval/labeled-posts.json`: 71 posts with expected signals (D25, D26), including hard negatives (a house bought in a video game, "my sister had a baby", housing market news, sarcasm, song lyrics, ads).
- `npm run eval` prints precision, recall, precision@20 and per-type hits for two modes: keyword-only baseline (`eval/metrics.ts`, no LLM) vs. the signal engine (D38).

## 13. Extension points (keep these easy)

- Add a new life event -> one entry in `config/signals.ts`
- Change a weight or the lead threshold -> `config/scoring.ts`
- Change the tone of drafts -> `config/tone.ts` or `prompts/draft.ts`
- Add a source -> one adapter file + register it
- Run monitoring every hour -> call the existing collector from a schedule
- Add a filter to the lead list (by event, source, language)
