# Decisions

Each entry: what was decided, why, and what else was considered. Add to it when a real trade-off is made.

## Product

### D1. A signal engine, not keyword search
- **Decision:** treat keywords as seeds. Detect life-event signals with an LLM even when the keyword never appears, then score and aggregate them per person.
- **Why:** people describe life moments indirectly ("got the keys today"). Keyword matching misses most of them and lets in noise. Several weak posts from one person can add up to a strong lead.
- **Considered:** plain keyword search plus draft generation. Simpler, but low precision and recall.

### D2. The four life events are examples
- **Decision:** a configurable taxonomy covering new baby, home purchase, loss of a parent, new business, marriage, caring for parents, new job, kids starting school, divorce, and direct questions about life insurance.
- **Why:** the listed events are illustrative. Config makes adding an event a one-line change.

### D3. Third-party events are not leads
- **Decision:** only signals where the author is the subject count ("my sister had a baby" does not).
- **Why:** the person posting is not the one with the new need.

### D4. Sensitive posts get gentle drafts, health is excluded
- **Decision:** grief, divorce and difficult personal news get a condolence or support message with no product mention, marked "sensitive". Health conditions are excluded entirely.
- **Why:** outreach to someone in a hard moment must be human first. Health data is a special category under GDPR, and outreach about it would be inappropriate.

### D5. First messages never pitch
- **Decision:** drafts respond to what the person said, never hide that the sender works at Amanet, and contain no insurance pitch, links or pressure.
- **Why:** the brief asks for a genuine conversation. A pitch in a first message reads as spam and is likely to break platform rules.

### D6. Human in the loop, copy and open
- **Decision:** the app never posts. Approving a draft unlocks "copy and open the original post", and the reviewer sends it themselves. Every action is in an audit log.
- **Why:** the requirement that nothing is sent automatically. Posting through each platform would also need per-platform login for each rep, which is a large extra scope.
- **Considered:** posting after approval through each platform's API. A good next step.

## Data sources

### D7. Bluesky, YouTube comments, Mastodon, and manual import (manual import dropped, D39)
- **Why:** all three have official APIs that allow this kind of search for free. YouTube comments on life-event videos ("first time home buyer tips") are rich in first-person signals. Manual import covers Facebook, Instagram and Reddit without automated collection.

### D8. No Reddit
- **Why:** self-service Data API access closed in November 2025 under the Responsible Builder Policy, and new access requests stopped on 31 October 2026. Devvit apps only run inside communities the developer moderates, and commercial use of Reddit data needs written approval.
- **Next step with more time:** a commercial data agreement with Reddit.

### D9. No scraping of Facebook or Instagram
- **Why:** Meta's terms forbid automated collection without permission, logged in or not (terms updated January 2025). The official options need app review: Threads keyword search needs the `threads_keyword_search` permission, and Instagram hashtag search is limited to 30 unique hashtags per 7 days and does not allow commenting.
- **Next step with more time:** apply for Meta's official API access.

### D10. X is optional
- **Why:** X's API is pay-per-use (about $0.005 per post read). Cheap, but it adds a paid dependency. The adapter design makes it easy to add later.

## Architecture

### D11. Hybrid collection: daily collector plus "Fetch fresh"
- **Decision:** a scheduled collector runs the taxonomy daily. The user's search reads the database instantly, and "Fetch fresh" runs the user's own keywords live through the same `ingest()` pipeline.
- **Why:** search-only is slow (fetch plus LLM on every search), burns tight API quotas (YouTube search is 100 calls per day), and can never build per-person history. Collect-only misses new keywords.
- **Note:** Vercel Hobby cron runs at most once per day, which is fine for life events. Hourly monitoring is one schedule change away.

### D12. Store signals, not everything
- **Decision:** a cheap pre-filter runs before the LLM. Posts with no signal are discarded and never stored (only their IDs, for dedupe). Stored data auto-deletes after 30 days. Dismissed people are deleted.
- **Why:** publicly available personal data is still covered by data protection law. Storing the minimum also keeps costs down.

### D13. Evidence must be quoted
- **Decision:** every signal stores the exact quote that triggered it, and the code checks that the quote appears in the post.
- **Why:** reviewers can see why someone is a lead, and invented evidence from the LLM gets caught.

### D14. Recorded data as a visible fallback
- **Decision:** if a source API fails or is rate-limited, the app uses recorded fixtures and shows a "recorded data" badge.
- **Why:** a broken third-party API should not break the app, and hiding that the data is recorded would be misleading.

### D15. Simple shared login
- **Why:** the app spends API keys with small daily quotas (D27) and shows personal posts, so it needs protection, but full user management is out of scope. The reviewer's name is captured at login for the audit log.

### D16. Config over code
- **Decision:** the taxonomy, weights, tone rules and prompts live in `src/config/`.
- **Why:** these are the things most likely to change.

### D17. Next.js 16 without Cache Components
- **Decision:** `cacheComponents` (on by default in the Next.js 16 template) is turned off.
- **Why:** every page is behind the shared login and shows live data from the database, so nothing can be prerendered. With Cache Components on, every cookie read must sit behind a `<Suspense>` boundary and every route is checked for "instant navigation", which adds code with no benefit here.
- **Considered:** keeping it on and using `use cache: private` for the session. Worth revisiting only if pages get slow.

### D18. Bluesky: app password if set, anonymous AppView otherwise; quote phrases
- **Found on 2026-11-29:** `public.api.bsky.app` returns 403 for `searchPosts`, but `api.bsky.app` answers without a token. The adapter logs in with the app password when `BLUESKY_HANDLE` and `BLUESKY_APP_PASSWORD` are set (the documented route) and falls back to anonymous access otherwise, so local development works with no account.
- **Risk:** anonymous search is undocumented and may stop. It also returns the first page only (up to 100 posts): any request with a `cursor` gets 403. Production should always set an app password.
- **Found:** search matches separate words unless the phrase is quoted. `got the keys` returned unrelated posts, while `"got the keys"` returned real move-ins plus song lyrics. Phrase-bank queries must be sent in quotes (Phase 2, `expandQueries`).
- **Fixtures** are committed, so they are pseudonymized when recorded: DIDs and handles are replaced with salted hashes (a new random salt per run, never saved), display names are dropped, and @mentions in the text are masked. Only the fields the adapter reads are kept. The post text itself is unchanged, so a determined person could still search for it on Bluesky. That is the trade-off for realistic test data.

### D19. Login: one shared password, no real rate limit yet
- **Decision:** a wrong password waits one second before answering. That makes a single guess slower but does not limit parallel guessing.
- **Why:** a real limit needs shared state across serverless instances (a failure counter in the database). The database is not set up yet, and the app has one internal user group.
- **Mitigation now:** `APP_PASSWORD` must be long and random (generate it with `openssl rand -base64 24`), so guessing is not practical.
- **Next step:** count failed logins per IP in Postgres and lock out after a threshold (Phase 4).
- **Done 2026-11-29:** see D41.

### D20. One Neon database for dev and production, for now
- **Decision:** local dev and production use the same `DATABASE_URL`. Secrets (`APP_PASSWORD`, `SESSION_SECRET`, `CRON_SECRET`) are separate.
- **Why:** only one database exists, and nothing is stored before Phase 2, so there is no data to mix up yet.
- **Risk:** from Phase 2, local test runs will write real leads into the production tables.
- **Next step:** create a Neon branch for production before real collection starts (Phase 4 at the latest).
- **Update 2026-11-29:** storing posts started in the shared database, by choice. Local test runs now write real leads that production shows.
- **Update 2026-11-29 (final):** no production branch. The project is a homework assignment, so one database stays for dev and production. Local test runs keep showing up in production. The unused `manual` enum value (D39) stays too.

### D21. Free AI providers: Groq first, Gemini as fallback
- **Decision:** signal extraction and drafts use Groq's free tier through its OpenAI-compatible API. When Groq returns a rate-limit error (429) or fails, the client falls back to Gemini's free tier. Both are called with plain `fetch` behind `src/lib/llm/`, so the provider is one env var (`LLM_PROVIDER`).
- **Why:** both free tiers need no card and cover this volume, since the pre-filter drops most posts before any LLM call and drafts are only generated when a lead is opened. Free tiers return a 429 instead of billing when a limit is hit.
- **Why Groq first:** the posts are personal (babies, grief, divorce). Groq is reported not to train on API data. On Gemini's free tier, Google may use prompts to improve its products, human reviewers may read them, and its terms ask users not to submit personal data. The EEA, Switzerland and UK exception does not cover Kosovo.
- **Risk:** Groq's free limits are small (around 30 requests and 8,000 tokens per minute on the larger models), so extraction batches must stay small. Exact limits are per account and shown in each console.
- **Considered:** Anthropic (paid), GitHub Models (retired in July 2026). For real use with personal data, a paid tier with no training on inputs is the right choice, and the provider interface makes the switch one env var.


### D22. Pre-filter: conservative rules, language checked by alphabet
- **Decision:** the pre-filter drops only clear noise: bot-labelled accounts, posts with under 15 letters, text mostly outside the Latin alphabet, more than 6 hashtags, ad and news phrases ("now playing", "NMLS", "AI summary from"), and the same text posted by several authors. Everything else goes to the LLM.
- **Why:** a post dropped here is never seen by anyone, so a wrong drop is a lost lead nobody notices. On the recorded Bluesky fixtures it drops 28 of 195 posts, all of them noise, and keeps every real move-in.
- **Why the alphabet, not the language tag:** Bluesky's `langs` comes from the author's app settings and is often wrong ("We got the keys of the house today!" is tagged `fr`). English and Albanian both use Latin letters, so the alphabet is a safe cheap check. Telling English and Albanian apart from French or Spanish is left to the LLM (`language: "other"`).
- **Considered:** a language-detection library. A new dependency, and short posts are where those libraries are least reliable.

### D23. One OpenAI-compatible LLM client, JSON mode, one signal per event per post
- **Decision:** Groq and Gemini are called through the same small `fetch` function (`src/lib/llm/chat.ts`), since both offer an OpenAI-compatible chat completions endpoint. Each provider is a config entry, not a file.
- **Decision:** replies use JSON mode (`response_format: json_object`), and zod checks the shape. Not Groq's strict `json_schema` mode.
- **Why:** Groq documents strict mode for `openai/gpt-oss-120b`, but Gemini's OpenAI-compatible endpoint does not clearly document `json_schema` (checked 2026-11-29), and no keys were available to test either. JSON mode plus zod works the same on both. Strict mode on Groq is worth trying once a key is set.
- **Decision:** within one post, only the strongest signal of each event type counts towards the person's score.
- **Why:** the model often returns two quotes for one event ("got the keys", "our first home"). With noisy-OR, both would count and inflate the score of a single post. Separate posts about the same event still add up, which is the point of per-person aggregation.

### D24. First live extraction run: keep reasoning low, tune with the eval set
- **Found on 2026-11-29:** extraction on the 167 fixture posts left after the pre-filter took about 2.5 minutes (21 batches: 19 on Groq, 2 on Gemini after Groq rate limits, none failed). It found every real move-in, and the health rule (D4) excluded posts about a hospital stay or a disability in some runs. The first prompt also made leads of jokes about life insurance, events from years ago, an estate agent's post, and "my father's life insurance policy" read as a lost parent. Rules for those were added to the prompt, plus a `long_ago` timing that the code drops.
- **Found:** answers vary between runs, even at temperature 0. The same post can be judged differently depending on which posts share its batch and whether Groq or Gemini answered. Health exclusion was the least stable judgment.
- **Decision:** keep `reasoning_effort: "low"` on Groq. On 8 hard posts run 3 times each, `low` gave the same answer on 7 of 8 posts every run, while `medium` was less stable (it dropped the strongest real lead in 2 of 3 runs) and costs more tokens.
- **Decision:** stop tuning the prompt by eye. The next prompt changes are measured on the labeled eval set.

### D25. Eval set: clear cases only, half synthetic, run through Vitest
- **Decision:** `eval/labeled-posts.json` has 81 posts: 41 real fixture posts with a clear answer and 40 synthetic posts written to cover event types and Albanian posts the fixtures lack. Ambiguous fixture posts (a dark joke about dying while insured, "looking back at when we bought the house") are left out.
- **Why:** labels that could go either way make the numbers mean nothing. Synthetic posts contain no real person, which suits a public repo.
- **Decision:** `npm run eval` runs the pre-filter, extraction and scoring through Vitest with its own config (`eval/vitest.config.mts`), so `npm test` never calls the LLM.
- **Why:** Vitest already runs our TypeScript with the `@/` alias, so no new runner package is needed.
- **Baseline on 2026-11-29 (3 runs each):** the first prompt scored precision 0.91 / 0.97 / 0.91 and recall 0.94 to 0.97. It always missed the Albanian post typed without ë/ç. A two-step prompt (decide `exclude` first, then find signals) scored precision 0.89 / 1.0 / 0.97 and recall 1.0 in all runs. Run 2's 1.0 is flattered: one batch of 8 posts failed on both providers. The remaining false leads change from run to run.

### D26. English only for now
- **Decision:** the app handles English posts only. The Albanian phrase bank is removed from `src/config/signals.ts` (the draft stays in `SIGNAL_TAXONOMY.md`), the prompt asks only "en" or "other", and `checkSignal()` drops every signal from a post the LLM marks as not English (`not_english`).
- **Why:** decided on 2026-11-29 to narrow the scope. Albanian needs its own reviewed phrase bank, tone rules and drafts, and the eval set had only synthetic Albanian posts.
- **Eval set:** 10 Albanian posts were removed. 2 stay with no expected signals, to check that non-English posts are not leads. 71 posts remain.
- **Next step:** bring back Albanian with reviewed phrases (with and without ë/ç), real labeled posts and Albanian drafts.

### D27. Free-tier LLM budgets shape every run
- **Found on 2026-11-29:** one extraction batch of 8 posts costs about 2,400 tokens on Groq (about 300 per post). Groq's free tier for `openai/gpt-oss-120b` allows 8,000 tokens a minute and 200,000 a day: about 3 batches a minute and about 650 posts a day. Gemini's free tier allows only 20 requests a day for `gemini-2.5-flash`. A day of eval runs used up both, and every batch then failed.
- **Decision:** on a Groq 429, wait up to 60 seconds (it resets within a minute) instead of 20, so the Gemini fallback is kept for real outages. Cap one run at 48 posts (6 batches, about 2 minutes at worst), well inside Vercel's 300-second limit.
- **Consequence:** the daily collector must fit about 650 posts a day, including "Fetch fresh" runs, and `npm run eval` (about 70 posts a run) spends the same budget. Dev and production share the key's budget.
- **Considered:** larger batches (the system prompt is the same in every call, so bigger batches cost fewer tokens per post), and `openai/gpt-oss-20b`, which has its own daily budget. Both are worth measuring with the eval set. For real use, a paid tier removes the limit.

### D28. Retention as its own daily cron route
- **Decision:** `/api/cron/retention` runs once a day (Vercel Cron, 03:00 UTC, `vercel.json`). In one `db.batch()` transaction it deletes drafts, posts (and with them their signals) and `processed` rows stored more than 30 days ago (`src/config/retention.ts`), then every person with no signal left.
- **Why its own route:** retention must keep running even if collection fails or is turned off, and it started before the collector exists. The two crons fit the Hobby plan.
- **Age is counted from when we stored the data,** not from when the post was written, which is what "auto-deletes after 30 days" promises. Old posts add nothing to scores anyway (`scoringConfig.windowDays`).
- **Kept:** `audit_log`, which records who did what. Revisit if audit entries start to hold post text.
- **Auth:** the proxy lets `/api/cron/*` through without a session, so the route checks `Authorization: Bearer <CRON_SECRET>` in constant time (`isCronRequest`). Without a CRON_SECRET of at least 32 characters it refuses every request.
- **Checked live on 2026-11-29** with rows backdated by 40 days: exactly those were deleted, the real rows stayed.

### D29. Recorded-data fallback: only for the same keyword, always flagged
- **Decision:** when a live search fails, `ingest()` uses the fixture recorded for the same keyword (matched ignoring case and quotes), never a different one. With no matching recording, the error is shown and nothing is filled in. `USE_FIXTURES=true` uses recordings only.
- **Why:** showing posts for another keyword would look like real results for this one. D14 asks that recorded data is never hidden, so it carries a banner, a per-person badge and a note on the failed query.
- **Recorded posts are stored like live ones, with `from_fixture = true`.** Once handled they count as seen, so repeated fallbacks do not spend the LLM budget again, and the review queue can show the badge. They are deleted after 30 days like everything else.
- **Trade-off:** fixtures are pseudonymized (D18), so recorded leads have made-up handles and their links do not open the real post. The banner says so. A recorded lead cannot be contacted; it shows what the engine finds.
- **Deploy:** files read at runtime are only deployed if listed, so `next.config.ts` adds `fixtures/**/*.json` to `outputFileTracingIncludes` for `/api/ingest` and the future `/api/cron/collect` (checked in the build's trace files).

### D30. Multi-word keywords are searched as exact phrases
- **Decision:** `expandQueries()` puts quotes around every multi-word phrase: phrase-bank phrases and the user's own keywords. Single words, hashtags, and keywords that already use quotes or search operators (`-word`, `from:`, `#`, `@`, `OR`, `AND`) are sent as written.
- **Why:** Bluesky matches the separate words of an unquoted phrase. Checked again on 2026-11-29: of 50 results for `got the keys`, 7 contained the phrase; for `"got the keys"`, 46 did. Loose matches cost LLM budget (D27) and find nothing.
- **Trade-off:** a user who wants two words anywhere in a post must write them as separate keywords or use an operator. The form's help text says phrases are searched exactly.
- **Also:** `ingest()` takes `phraseBankTypes` (and `maxQueries`) so the daily collector can search the taxonomy's phrases. The phrase bank has more than 30 phrases, far more than one day's LLM budget covers, so the collector must pick a few per day.

### D31. YouTube: few videos, recent comments, pseudonymized fixtures
- **Decision:** per query, find 5 videos (`search.list`, 100 quota units) and read up to 100 of the newest comments on each (`commentThreads.list`, 1 unit). Comments older than 30 days are skipped before the LLM, since they add almost nothing to a score and would spend the LLM budget (D27). A video with comments turned off is skipped. A used-up quota (YouTube answers 403 `quotaExceeded`) is reported as a rate limit, so the recorded-data fallback applies (D29).
- **Why:** the search call is the scarce one (about 100 a day on the default quota), the comment call is cheap. Checked live on 2026-11-29: `"pregnancy announcement"` gave 13 comments from the last 30 days across 5 videos.
- **Cache:** a query's video list is reused for 6 hours, in memory. That only helps within one server instance; a shared cache would need the database and can come with the collector.
- **Fixtures** (`npm run fixtures:youtube`): channel ids, names, channel links and comment ids are replaced with salted hashes, and @mentions masked. Video ids are kept so recordings point at real videos. As with Bluesky (D18), the comment text is unchanged and could be searched for. The age filter does not apply to recorded data, or a fixture would be empty a month after recording.

### D32. Mastodon: hashtags only, and respect authors who opted out of search
- **Decision:** a query becomes up to 3 hashtags. A phrase from the phrase bank gives its event type's hashtags ("got the keys" becomes #newhome, #firsthome, #homeowner); a hashtag or single word is used as it is; any other phrase is joined into one tag. Each tag is read on each instance in `MASTODON_INSTANCES` without a login, and posts seen on several instances are merged by their global ActivityPub `uri`.
- **Decision:** skip authors whose account has `noindex: true` or `indexable: false`. On 2026-11-29 that was 9 to 12 of 40 posts per timeline.
- **Why:** hashtags are a public discovery channel, but collecting posts for outreach goes further than discovery, and Mastodon users set these flags to say they do not want their posts indexed. Respecting them fits the "respect each platform's terms" rule and the norms of the Fediverse. The cost is about a quarter of the posts.
- **Found:** the existing pre-filter handles Mastodon well. Under #pregnant it dropped explicit spam written in decorative Unicode letters ("other language") and posts with 10 to 60 hashtags (adult content ads, an astrology promo, fundraising appeals). None was a lead.
- **Fixtures** (`npm run fixtures:mastodon`): account names, links and post ids (which contain the username) are replaced with salted hashes, display names dropped, and mention links masked. Explicit adult spam is left out of the recordings, because the repository is public. As with Bluesky (D18), the post text is otherwise unchanged.
- **Trade-off:** home-purchase and life-insurance tags are quiet on the two default instances (5 and 4 posts in 30 days). More instances can be added in `MASTODON_INSTANCES` without code changes.

### D33. Strict JSON Schema output: built, but off on the free tier
- **Decision:** the LLM client can send the zod schema as a strict JSON Schema (`z.toJSONSchema`, `response_format: json_schema`, `strict: true`) to providers with `jsonSchema: true` in `src/config/llm.ts`. It is off for Groq for now. Gemini always uses JSON mode. A unit test checks that the extraction schema stays strict-compatible (every field required, no extra properties).
- **Measured on 2026-11-29:** Groq accepted the generated schema for `openai/gpt-oss-120b`. The same batch of 8 posts cost 2,682 tokens in strict mode against 2,118 in JSON mode (+27%): the schema adds about 230 prompt tokens, and the reply comes back pretty-printed. In two eval runs per mode (Groq only), strict mode lost one batch of 8 posts to the per-minute limit in each run; JSON mode lost none and scored precision 0.96 and recall 0.92 in both. JSON mode produced no invalid replies all day, so strict mode had nothing to fix. The remaining errors are judgments, which a schema cannot change.
- **Why off:** on Groq's free tier, tokens per minute are the binding limit (D27), and 27% more tokens per batch means more lost batches.
- **Next step:** turn it on with a paid tier, and consider an enum of taxonomy ids for `type` then.

### D34. Lead scores are computed when the page is read
- **Decision:** the search page and lead detail load every stored signal with its post and person (`listLeadRows`), then group and score them in code (`buildLeads` in `src/lib/leads.ts`) with today's date. `people.score` is still written at ingest, but the UI does not read it.
- **Why:** a stored score is only right on the day it was computed: recency halves it every 30 days. Scoring on read keeps the ranking, the score and the per-signal breakdown in agreement. Filters (event type, source, below threshold) are URL parameters on a plain GET form, so a filtered view can be bookmarked and works without JavaScript.
- **Trade-off:** each page view reads all stored signals. That is fine at this size (30 days of signals only, D12). If it grows, sort and limit in SQL on `people.score` and refresh that column daily from the collector.

### D35. Drafts: written on a button press, sign-off added in code, rules checked in code
- **Decision:** the lead page has a "Write draft" button (a Server Action). It replies to the post with the lead's strongest signal. The LLM writes only the body. Code checks length (the platform limit minus the sign-off), links, hashtags and product words (`toneConfig.bannedWords`), and if a rule is broken shows the model its draft and the broken rules and asks once more. Then code appends "— <DRAFT_SIGNOFF or reviewer name> from Amanet". If any of the person's signals is sensitive, the whole draft follows the sensitive rules. One draft per person for now. Each draft is written to `audit_log` as `draft.generate` in the same transaction.
- **Why:** ARCHITECTURE.md said "when a reviewer opens a lead", but writing on page view would spend free-tier LLM calls on every visit or link prefetch (D27). A sign-off added in code means the model cannot leave out who the sender works for (D5). The banned-word check catches a pitch the prompt failed to stop.
- **Measured on 2026-11-29:** six drafts for the top real leads (Groq) were all specific to the post, with no pitch and no rule broken. On a post with a wedding, a new home and a father's death, the draft congratulated and then offered condolence, although the sensitive rules say "no congratulations". Left as is for now: for a mixed post this reads as humane.
- **Trade-off:** the banned-word list is blunt ("quote" as a noun is banned too). The reviewer edits every draft anyway.

### D36. Review actions, and a do-not-contact list that outlives the person
- **Decision:** the lead page has Approve, Save edit, Back to editing, Copy and open post, Do not contact (a toggle) and Reject (Approve and Back to editing were later folded into Copy and open post, D43). Each Server Action checks the session, then updates a draft only from the expected status (`WHERE status IN (...)`), so a stale page cannot approve twice or edit an approved draft. Approve sets the person to `reviewing`, Copy sets the draft to `actioned` and the person to `contacted`. An edit must keep the company name (the sign-off, D5); other rule breaks show as warnings, since a person wrote them. Reject deletes the person at once (with posts, signals and drafts) and logs an optional reason. Every action writes an `audit_log` row with ids and the reviewer's name, never post text; `/audit` shows the latest 200.
- **Do not contact:** stored in its own table, `do_not_contact` (platform + author id, who set it, when), as well as on the person row. People rows are deleted by Reject and by the 30-day retention job, so a flag only on `people` would be lost and a new post would bring the person back. The retention job leaves this table alone. `ingest()` skips posts by these authors right after dedupe, before the pre-filter and any LLM call, and marks them processed.
- **Trade-off:** keeping author ids past 30 days goes against "store the minimum", but it is what the person asked for, and the table holds no content. Turning the toggle off deletes the row. A rejected person (without do not contact) can come back if they post again, which is intended: Reject means "not this time".

### D37. Daily collector: two event types a day, one run per source
- **Decision:** `/api/cron/collect` runs at 06:00 UTC (Vercel Cron, `vercel.json`), three hours after retention. It searches two event types a day in rotation (worked out from the date, so nothing is stored; every lead type comes round every 5 days). It calls `ingest()` once per source with queries that suit the source: quoted phrase-bank phrases for Bluesky, the event types' hashtags for Mastodon. Bluesky may send 32 posts to the LLM and Mastodon 16, so a day costs at most 48 posts, the same as one "Fetch fresh" run. YouTube is left out (100 quota units per search, D31). Settings live in `src/config/collector.ts`.
- **Why one run per source:** Mastodon turns every phrase of an event type into the same few hashtags (D32), so phrase queries would read the same timelines again and again. `ingest()` got a `maxPostsToAnalyze` option so the per-run LLM cap can be shared out.
- **Measured on 2026-11-30 (local run, real APIs):** 45 seconds. Bluesky fetched 200 posts and analyzed 32: 10 leads, 11 posts stored. Mastodon fetched 73, but one batch of 8 hit Groq's rate limit and Gemini's daily limit; those posts are retried by a later run. Posts reach the LLM in fetch order, so with 20 posts per query the first queries took all 32 places. Now 5 per query, so every query gets a share.
- **Trade-off:** 48 posts a day is a small sample of what is posted. More needs a paid LLM tier (D27), not more code.

### D38. Eval: a keyword baseline and precision@20
- **Decision:** `npm run eval` compares the signal engine with a keyword-only baseline on the same labeled posts (`eval/metrics.ts`). The baseline calls a post a lead if it contains any phrase-bank phrase or taxonomy hashtag, and scores it by the strongest matched event's weight: no pre-filter, no LLM, no subject or timing check. precision@20 takes each method's leads ranked by score (ties by id), the top 20 as the review queue shows them, and counts the real leads among them. If a method finds fewer than 20 leads, the share is of those shown.
- **Measured on 2026-11-30 (one run, 71 posts, 24 real leads):** signal engine precision 1.00, recall 0.96, precision@20 1.00 (20 of 20). Keywords only: precision 0.43, recall 0.83, precision@20 0.55 (11 of 20), with 27 false leads. The engine's one miss, "Dropped her off at uni today", scored 0.28, just under the 0.3 threshold (kids_school weighs 0.4).
- **Why it matters:** it is the evidence for D1 (a signal engine, not keyword search). The keywords lose on exactly the hard negatives: other people's events, games, news, ads.
- **Caveat:** 71 posts is small, so one post moves precision@20 by 5 points, and half the set is synthetic (D25). The baseline is generous on recall, since many positives were written around the phrase bank.

### D39. No manual import page
- **Decision:** dropped from the plan on 2026-11-30. The app collects from Bluesky, YouTube comments and Mastodon only. Facebook, Instagram and Reddit posts are not covered at all.
- **Why:** the team decided it was not needed for now. It also removes the one path where reviewers would paste other people's posts into the app by hand.
- **Code:** `manual` stays a value of the database's `platform` enum and of `PLATFORMS`, unused. Removing an enum value means a migration that rewrites the enum on five tables of the shared database (D20), for a value no row has. The UI and `/api/ingest` use `SOURCE_PLATFORMS` (the searchable sources) instead. Drop the value with a migration when the database is next reorganized (for example with the production branch, D20).

### D40. Cron runs are written to the audit log
- **Decision:** both cron routes write one `audit_log` row per run (actor `cron`, action `cron.collect` or `cron.retention`) with the run's counts in `meta`, or `failed` and the error message. `/audit` shows them as one line, for example "bluesky: 200 fetched, 32 analyzed, 10 leads".
- **Why:** Vercel's Hobby plan keeps runtime logs for about an hour (checked on 2026-11-29: `vercel logs --since 7d` returned only the last hour). A run at 06:00 UTC could not be checked later in the day. The audit log is kept past retention and needs no new table.
- **What `meta` holds:** counts, event types, search queries (phrase-bank phrases, not user data) and error messages. No post text or author ids. A failed audit write is logged and does not change the route's answer.

### D41. Login rate limit: attempts per IP in Postgres
- **Decision:** every login attempt writes a row to `login_attempts` (migration 0002) before the password is checked. If one client made more than 10 attempts in 15 minutes, the login is refused without checking the password, so a right guess after the limit gains nothing. A successful login deletes that client's rows. The one-second wait on a wrong password stays. Settings: `src/config/login.ts`.
- **Store the minimum:** the table holds an HMAC of the IP (keyed with `SESSION_SECRET`) and a time, never the IP. Each attempt also deletes everyone's rows older than the window, so the table holds about 15 minutes of data and the retention job does not need to know about it.
- **Why insert first, then count:** both run in one transaction (`db.batch`). Parallel attempts each see the others' rows, so a burst of guesses cannot slip past the limit between "check" and "record".
- **IP:** the first `x-forwarded-for` entry, which Vercel sets itself. Locally there is none, so all local attempts share one "unknown" bucket.
- **Fails closed:** if the database cannot be reached, nobody can log in. The app needs the database for everything else anyway.
- **Limits:** per IP only. Someone with many IPs gets 10 guesses per IP per 15 minutes, so a long random `APP_PASSWORD` is still the main protection. A team behind one office IP shares one bucket: 10 typos in 15 minutes locks the office out for up to 15 minutes. No global limit, since that would let anyone lock the whole team out.
- **Checked on 2026-11-29 (local dev server, real database):** attempts 1 to 10 answered "Wrong password.", 11 and 12 "Too many login attempts".

### D42. A small design system, light theme only, strength as a word
- **Decision:** UI building blocks live in `src/components/ui/` (Button, Badge, Card, Input/Select/Textarea/Checkbox, Notice, EmptyState, Avatar, PageHeader, Skeleton, icons), styled from color tokens in `src/app/globals.css` (`bg-surface`, `text-ink-muted`, `border-line`, `bg-accent`). Pages compose these instead of repeating class strings. Formatters and helpers live in `src/lib/utils/`.
- **Look:** a light, calm workspace in the spirit of Attio: white cards with hairline borders, Inter, one blue accent for primary actions, soft tinted badges, people as table-like rows with an initials avatar.
- **Dark mode dropped.** The old dark theme made primary buttons near-black and doubled every color class (`dark:`). One theme halves the styling and is enough for an internal review tool. Bringing it back means redefining the tokens under `prefers-color-scheme: dark`, not touching components.
- **No score numbers in the UI.** The list and lead page show Strong / Medium / Weak (`leadStrength()`, thresholds in `src/config/scoring.ts`: strong from 0.6, medium from the lead threshold) and each signal as its event ("Buying a home"), with tier word and timing on hover (D43). The formula is not explained on the page (removed in D43); it is in ARCHITECTURE.md. Scores are still computed and ranked exactly as before (D34); the eval and the code keep the numbers.
- **No new dependencies:** no shadcn/ui, clsx or icon library. `cn()` joins class names, icons are a few inline SVGs.

### D43. Copying is the approval; one panel for every lead action
- **Decision:** the lead page has no Approve button. A pending draft is edited in place, and "Copy and open post" checks the text (not empty, keeps the Amanet sign-off), opens the post, copies the text, and then one Server Action saves the edit, approves and marks it copied. Write draft or Copy and open post, Do not contact and Reject sit together in one "Next step" card. Reject confirms in place with the optional reason, instead of a browser dialog. "Back to editing" is gone. Signal tags show only the event; tier and timing ("Announced · Recently") moved to a hover title, and the "How strength is worked out" note was removed.
- **Why:** user feedback on 2026-11-29. "Approve" read as if it might send a message, though it only unlocked the copy button, and every draft took two clicks. The actions were split over two cards, so they did not read as one choice. The repeated "Announced · Recently" under every tag was noise.
- **Trade-off:** a copied draft can no longer go back to editing; it can be copied again. The audit log still writes `draft.edit`, `draft.approve` and `draft.copy` rows for one click, so the trail reads the same as before. The text is checked in the browser before the post opens, and again on the server; if the server check failed anyway, the post would already be open with the text on the clipboard.

### D44. A Status column, worked out on read
- **Decision:** the lead table has a Status column: New, Draft ready, Contacted or Do not contact. `leadStage()` in `src/lib/leads.ts` works it out from what is already stored: the do-not-contact flag wins, then `people.status = contacted`, then "a draft exists" (an `exists` subquery in `listLeadRows()`), else New. The lead page shows the same badge next to strength. The old status and do-not-contact flags beside the name are gone, since the badge covers both.
- **Why derived, not a new `person_status` value:** "a draft was written" is already true in `drafts`, so a second copy in `people` could drift, and existing rows would need a backfill. No migration.
- **Trade-off:** `reviewing` (approved, not copied) shows as Draft ready. Since D43 it only lasts inside one click, so it is not worth its own word. Rejected people are deleted, so there is no "Rejected" status; the audit log has those.
