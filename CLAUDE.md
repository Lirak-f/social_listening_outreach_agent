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
  -> Source adapters      Bluesky, YouTube comments, Mastodon hashtags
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

**Do not build:** a manual import page (dropped, D39), Reddit API or Devvit collection, Facebook or Instagram scraping, Threads or Instagram APIs (need app review), X (paid). Reasons are in `docs/DECISIONS.md`.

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

- Current phase: **Phase 4 done (all phases done).** Only the "Later" list in `docs/PLAN.md` is left.
- Production: https://social-listening-outreach-agent.vercel.app (Vercel project `lirakfs-projects/social-listening-outreach-agent`, connected to GitHub `main`, so a push deploys). Production has its own SESSION_SECRET and CRON_SECRET, plus GROQ/GEMINI, Bluesky and YouTube keys, and shares the one Neon database with local dev. Its APP_PASSWORD was set to the same value as `.env.local` on 2026-11-30, at the user's request.
- Works: Next.js 16 app, shared login (`src/proxy.ts`), Drizzle schema on Neon (migrations 0000 to 0002, all applied). Sources: Bluesky, YouTube comments (D31), Mastodon hashtags (D32), with a recorded-data fallback (D29). `ingest()` runs the full pipeline and skips do-not-contact authors before any LLM call. Search page reads ranked leads from the database, scored on read (D34), with event, source and threshold filters. Lead detail shows evidence, post links and score breakdown. "Write draft" writes a reply with tone rules checked in code and the Amanet sign-off added (D35). Approve, edit, back to editing, copy and open post, reject (deletes the person), do not contact (own table, survives deletion, D36). `/audit` lists every action, plus one row per cron run with its counts (D40). Login limited to 10 attempts per IP per 15 minutes, IP stored as an HMAC (D41). Loading, error and not-found pages; the empty lead list says why it is empty. README written. Crons: retention 03:00 UTC (D28), collector 06:00 UTC, two event types a day, at most 48 posts to the LLM (D37). `npm run eval`: engine precision 1.00, recall 0.96, precision@20 1.00; keywords only 0.43, 0.83, 0.55 (D38). Manual import dropped (D39). 216 unit tests.
- Next: nothing planned. Ideas are in "Later" in `docs/PLAN.md` (Albanian, query expansion, regenerate draft, fairer LLM cap per query).
- Known: the browser click-through, the first production collector run and the production end-to-end check were marked done by the user on 2026-11-29; no Claude session has had browser tools. Production GROQ_API_KEY: the user updates it when needed. Production CRON_SECRET length is unverified; no `cron.collect` row on `/audit` after 06:00 UTC likely means a 401 (secret under 32 characters). Dev and production share one database for good (D20, homework project). Vercel Hobby keeps runtime logs about an hour. `error.tsx` was not triggered live yet. A missing lead page answers 200, not 404, because `loading.tsx` streams first (it renders the not-found page with noindex). Free-tier budgets are small (D27): Groq about 650 posts a day, Gemini 20 requests a day, and a collector run can hit Groq's per-minute limit (those posts are retried later). Answers vary a little between runs (D24). The login limit is per IP only, so a team on one IP shares it (D41).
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
npm run eval              # engine vs keyword baseline on eval/labeled-posts.json (calls the real LLM; EVAL_RUNS=3 for variance)
curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/collect   # run the daily collector by hand
```

## Custom commands

- `/session-end`: update status and plan checkboxes, then propose a commit
