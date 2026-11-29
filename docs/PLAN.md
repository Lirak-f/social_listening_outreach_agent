# Build plan

Build in this order. Each phase ends with a working, deployed app.

## Phase 1: Foundation
- [ ] `git init`, first commit with the docs
- [ ] Scaffold Next.js + TypeScript + Tailwind, ESLint, Vitest
- [ ] Neon database, Drizzle schema (`ARCHITECTURE.md` section 9), first migration
- [ ] `src/lib/sources/types.ts` + Bluesky adapter (app password auth)
- [ ] `ingest()` skeleton: fetch, normalize, dedupe (no LLM yet), called from a button
- [ ] Simple shared login (middleware + cookie + reviewer name)
- [ ] Deploy to Vercel with env vars set
- [ ] Record the first Bluesky fixtures

## Phase 2: Signal engine
- [ ] `src/config/signals.ts` from `SIGNAL_TAXONOMY.md`, plus `scoring.ts`
- [ ] Pre-filter (rules)
- [ ] LLM client + extraction prompt + zod schema + evidence check
- [ ] Scoring + person aggregation (unit tests)
- [ ] YouTube adapter (search videos, read comments) + fixtures
- [ ] Mastodon adapter (hashtags) + fixtures
- [ ] Fixture fallback with a "recorded data" flag
- [ ] Labeled eval set (60+ posts, including hard negatives)

## Phase 3: Review experience
- [ ] Search page: keywords, source filters, "Fetch fresh", ranked lead list
- [ ] Lead detail: signals, highlighted evidence, links to original posts, score breakdown
- [ ] Draft generation (tone rules, sensitive handling, language follows the post)
- [ ] Edit, approve, reject, "copy and open post", do-not-contact
- [ ] Audit log
- [ ] Manual import page
- [ ] Daily cron route + retention job
- [ ] `npm run eval`: keyword baseline vs signal engine, precision@20

## Phase 4: Polish
- [ ] Empty, loading and error states
- [ ] Seed the production database by running the collector
- [ ] README: what it is, how to run it, env vars, architecture summary, known limits
- [ ] End-to-end check on the production URL

## Later
- [ ] LLM query expansion for user keywords
- [ ] "Regenerate draft" with a tone option
- [ ] More frequent monitoring via a GitHub Actions schedule
- [ ] X adapter behind a flag
