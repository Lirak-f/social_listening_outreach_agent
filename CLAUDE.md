# Social Listening Outreach Agent

Project context for Claude. Read this file first, then the docs in `docs/` as needed.

## What we are building

A web app for a life insurance team. A user enters keywords or hashtags. The app finds people publicly talking about life moments that suggest they may need life insurance (a new baby, buying a home, losing a parent, starting a business, and more), collects what they said, and suggests a thoughtful reply or message for each person. A human reviews every message. Nothing is sent automatically.

The core is a **signal engine**, not keyword search:

- Keywords and hashtags are seeds. The life events above are examples, not the full scope.
- The engine detects life-event signals even when a post never uses the keyword ("finally got the keys today" is a home purchase).
- Signals are scored and aggregated **per person**, so several weak posts from one author can add up to a strong lead.

Architecture: `docs/ARCHITECTURE.md`. Decisions and their reasons: `docs/DECISIONS.md`. Build order: `docs/PLAN.md`.

## Hard requirements

1. Use only public data or official APIs. Respect each platform's terms. **No scraping.**
2. **Nothing is sent automatically.** A person reviews every message first.
3. The code must stay readable and explainable line by line.

## How to work in this repo

- **Keep code simple and explainable.** Prefer plain functions and clear names over clever abstractions. Comment only what is not obvious. When you write or change code, say in a few sentences what it does and why.
- **Small, meaningful commits** after each working step, with clear messages (for example `feat(sources): add Bluesky adapter`). Commits use the local git identity only: **no `Co-Authored-By` or other AI attribution lines** in commit messages or PR descriptions.
- **Record real trade-offs** in `docs/DECISIONS.md`.
- **Config over code.** The signal taxonomy, weights, prompts, tone rules and source settings live in `src/config/`, never inline.
- **Ask before** adding a new dependency, paid service or infrastructure piece.
- **Never commit secrets.** Keys live in `.env.local`. `.env.example` lists every variable.
- **The repository is public.** Never commit real personal data. Fixtures from every source are pseudonymized when recorded (see `scripts/record-bluesky-fixtures.mts` and D18): replace author IDs and handles, drop display names, mask @mentions.
- At the end of a working session, run `/session-end` so the next chat starts with accurate status.

## Stack

| Layer      | Choice                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------- |
| App        | Next.js (App Router) + TypeScript (strict)                                                                |
| UI         | Tailwind CSS, shadcn/ui where it saves time                                                               |
| Database   | Postgres on Neon, Drizzle ORM and migrations                                                              |
| AI         | Groq free tier (OpenAI-compatible API), Gemini free tier as fallback on rate limits, behind a small provider interface in `src/lib/llm/` using plain `fetch` (no SDK). Every LLM output is validated with zod (D21) |
| Tests      | Vitest (scoring, pre-filter, normalization, adapters with fixtures)                                       |
| Hosting    | Vercel                                                                                                    |
| Scheduling | Vercel Cron, once per day (Hobby plan minimum), plus a "Fetch fresh" button                               |

## Architecture in one picture

```
Seeds (user keywords + taxonomy phrase bank)
  -> Source adapters      Bluesky, YouTube comments, Mastodon hashtags, Manual import
  -> Normalize + dedupe   one NormalizedPost shape, unique on (platform, externalId)
  -> Pre-filter           cheap rules: language, length, brand/news/bot patterns
  -> Signal extraction    LLM, structured output: type, tier, subject, timing, evidence, confidence
  -> Store only signals   posts with no signal are discarded, never stored
  -> Person aggregation   merge signals per author
  -> Scoring              tier x event weight x confidence x recency x subject
  -> Review queue         ranked people, evidence highlighted
  -> Draft                LLM, tone rules, sensitive handling
  -> Human review         approve / edit / reject, then copy + open the original post
```

Both the daily collector and the "Fetch fresh" button call the same `ingest(queries, sources)` function.

## Sources

| Source        | Access                                                       | Notes                                                                                                                         |
| ------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Bluesky       | Official API, `app.bsky.feed.searchPosts`, free app password | Primary source. Keyword search                                                                                                |
| YouTube       | Data API v3, API key                                         | `search.list` has its own bucket of 100 calls per day. `commentThreads.list` costs 1 unit. Read comments on life-event videos |
| Mastodon      | Public REST API, hashtag timelines, no auth                  | Full-text status search needs login, so use hashtags                                                                          |
| Manual import | Paste text + link                                            | For Facebook, Instagram and Reddit posts a user finds while browsing. No automated collection                                 |

**Do not build:** Reddit API or Devvit collection, Facebook or Instagram scraping, Threads or Instagram APIs (need app review), X (paid). Reasons are in `docs/DECISIONS.md`.

## Product rules

- Third-party events ("my sister had a baby") are **not** leads. Only `subject: self`.
- Health conditions are **excluded** at extraction.
- Sensitive posts (grief, divorce, difficult personal news) get a gentle draft with **no product mention**, and a visible "sensitive" badge.
- First messages never pitch insurance. They respond to what the person said, in a human tone, and never hide that the sender works at Amanet.
- Store the minimum. Posts with no signal are never stored. Stored data auto-deletes after 30 days. Dismissed people are deleted.
- Simple shared login on the app.
- English posts only for now (D26). Non-English posts are not leads.
- If a source API fails or is rate-limited, fall back to recorded fixtures and show a "recorded data" badge. Never hide it.

## Status

- Current phase: **Phase 2 done** (except the eval label review). **Next: Phase 3, review experience.** See `docs/PLAN.md`.
- Production: https://social-listening-outreach-agent.vercel.app (Vercel project `lirakfs-projects/social-listening-outreach-agent`, connected to GitHub `main`, so a push deploys). Production has its own APP_PASSWORD, SESSION_SECRET and CRON_SECRET, plus GROQ/GEMINI, Bluesky and YouTube keys, and shares the one Neon database with local dev.
- Works: Next.js 16 app, shared login (`src/proxy.ts`), Drizzle schema on Neon. Sources: Bluesky (logged in), YouTube comments (D31), Mastodon hashtags (D32), with a recorded-data fallback for the same keyword (D29). `ingest()` runs the full pipeline: query expansion (phrases quoted, D30), fetch, dedupe, pre-filter (D22), LLM extraction (Groq, Gemini fallback, D23, D27, D33), per-person scoring, and storage (posts with a signal about the author, `processed` rows for the rest). "Fetch fresh" has source checkboxes and shows ranked people with highlighted evidence and the score breakdown. Daily Vercel Cron (03:00 UTC) calls `/api/cron/retention` to delete data stored more than 30 days ago (D28). `npm run eval` on 71 labeled posts: precision about 0.9 to 1.0, recall about 0.92 to 1.0. 160 unit tests.
- Next: Phase 3: search page reading the database, lead detail, drafts (English only, D26), approve/reject/do-not-contact, audit log, manual import, daily collector.
- Known: production GROQ_API_KEY is still the old key. Production CRON_SECRET length is unverified (Vercel hides it); if the first retention run at 03:00 UTC logs a 401, it is under 32 characters. Dev and production share one database by choice (D20), so local runs write leads that production shows. A dismissed person is deleted, so a new post would bring them back: do-not-contact must survive that. Free-tier budgets are small (D27): Groq about 650 posts a day, Gemini fallback 20 requests a day. Answers vary a little between runs (D24). Eval labels still need a review. No real login rate limit (D19).
- Next.js 16: middleware is now `proxy.ts`. Cache Components is off (D17). Read `node_modules/next/dist/docs/` before using unfamiliar APIs (see `AGENTS.md`).

## Commands

```bash
npm run dev               # start the dev server
npm run test              # run unit tests (Vitest)
npm run test:watch        # Vitest in watch mode
npm run build             # production build
npm run lint              # ESLint
npm run typecheck         # generate Next route types, then tsc
npm run db:generate       # write a new migration after changing src/lib/db/schema.ts
npm run db:migrate        # apply migrations to DATABASE_URL
npm run db:push           # push the schema directly (quick local iteration)
npm run db:studio         # browse the database in Drizzle Studio
npm run fixtures:bluesky  # re-record fixtures/bluesky/*.json
npm run fixtures:youtube  # re-record fixtures/youtube/*.json (YOUTUBE_API_KEY, about 105 quota units per query)
npm run fixtures:mastodon # re-record fixtures/mastodon/*.json (no key needed)
npm run eval              # signal engine on eval/labeled-posts.json (calls the real LLM; EVAL_RUNS=3 for variance)
```

## Custom commands

**One-time setup (if `.claude/commands/` does not exist yet):**

```bash
mkdir -p .claude/commands && mv _setup/claude-commands/*.md .claude/commands/ && rmdir _setup/claude-commands _setup
```

- `/session-end`: update status and plan checkboxes, then propose a commit
