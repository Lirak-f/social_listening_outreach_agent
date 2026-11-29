# Build plan

Build in this order. Each phase ends with a working, deployed app.

## Phase 1: Foundation

- [x] `git init`, first commit with the docs
- [x] Scaffold Next.js + TypeScript + Tailwind, ESLint, Vitest
- [x] Drizzle schema (`ARCHITECTURE.md` section 9), first migration (`drizzle/0000_init.sql`)
- [x] Create the Neon database, set `DATABASE_URL`, run `npm run db:migrate`
- [x] `src/lib/sources/types.ts` + Bluesky adapter (app password auth)
- [x] `ingest()` skeleton: fetch, normalize, dedupe (no LLM yet), called from a button
- [x] Simple shared login (proxy + cookie + reviewer name)
- [x] Deploy to Vercel with env vars set (https://social-listening-outreach-agent.vercel.app)
- [x] Record the first Bluesky fixtures

## Phase 2: Signal engine

- [x] `src/config/signals.ts` from `SIGNAL_TAXONOMY.md`, plus `scoring.ts`
- [x] Pre-filter (rules). Bluesky's `bot` author label is in the fixtures and is a cheap signal
- [x] LLM client: Groq primary, Gemini fallback on 429, plain `fetch`, settings in `src/config/llm.ts` (D21)
- [x] Extraction prompt + zod schema + evidence check
- [x] Scoring + person aggregation (unit tests)
- [x] YouTube adapter (search videos, read comments) + pseudonymized fixtures (D31); source checkboxes in "Fetch fresh"
- [x] Mastodon adapter (hashtags) + pseudonymized fixtures (D32)
- [x] Fixture fallback with a "recorded data" flag (D29)
- [x] `expandQueries`: phrase-bank phrases and the user's multi-word keywords are sent in quotes (D18, D30)
- [x] Wire pre-filter, extraction and aggregation into `ingest()`; "Fetch fresh" shows ranked people with evidence and score breakdown
- [x] Run extraction on the recorded fixtures with a real Groq key and tune the prompt (D24)
- [x] Try Groq strict `json_schema` mode: built behind `jsonSchema` in `src/config/llm.ts`, off on the free tier (D33)
- [x] `ingest()` persists posts with signals and writes `processed` rows for the rest (into the shared database for now, D20)
- [x] Labeled eval set (71 posts in `eval/labeled-posts.json` after D26, including hard negatives) and `npm run eval` (precision, recall, per type, `EVAL_RUNS=3` for variance)
- [x] Review the eval labels

## Phase 3: Review experience

- [x] Search page: keywords, source filters, "Fetch fresh", ranked lead list read from the database (D34)
- [x] Lead detail: signals, highlighted evidence, links to original posts, score breakdown
- [x] Draft generation (tone rules, sensitive handling, English only for now, D26): "Write draft" button, rules checked in code (D35)
- [x] Edit, approve, reject, "copy and open post", do-not-contact (kept in its own table, skipped by ingest, D36)
- [x] Audit log (every review action, `/audit` page)
- [x] Retention job: `/api/cron/retention`, daily Vercel Cron at 03:00 UTC (D28)
- [x] Daily collector cron route: two event types a day, one run per source, at most 48 posts to the LLM (D27, D30, D37)
- [x] `npm run eval`: add the keyword baseline and precision@20 (engine 1.00 vs keywords 0.55, D38)

## Phase 4: Polish

- [ ] Click through the review buttons in a browser once (Write draft, Approve, Copy and open post, Do not contact, Reject); so far only queries, rendering and types are checked
- [ ] Check the first collector run (06:00 UTC) on `/audit` (each cron run writes an audit row with its counts, D40; Hobby keeps Vercel logs for about an hour)
- [x] Empty, loading and error states (`loading.tsx`, `error.tsx`, lead `not-found.tsx`, empty lead list says why)
- [x] ~~Separate Neon branch for production data~~: not needed, one database stays (D20). The unused `manual` enum value stays too (D39)
- [x] Login rate limit: attempts per IP in Postgres, refused past 10 in 15 minutes (D19, D41)
- [ ] Seed the production database by running the collector
- [x] README: what it is, how to run it, env vars, architecture summary, known limits
- [ ] End-to-end check on the production URL

## Later

- [ ] Albanian posts and drafts (draft phrases in `SIGNAL_TAXONOMY.md`, D26)
- [ ] LLM query expansion for user keywords
- [ ] "Regenerate draft" with a tone option
- [ ] More frequent monitoring via a GitHub Actions schedule
- [ ] Share the per-run LLM cap fairly across queries in `ingest()` (posts reach the LLM in fetch order, D37)
- [ ] Contact form for details a person shares in conversation (asked about, not wanted for now)
- [ ] X adapter behind a flag
