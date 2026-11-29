# Social Listening Outreach Agent

A web app for a life insurance team. It finds people publicly sharing life moments that can change their need for life insurance (a new baby, buying a home, losing a parent, starting a business, and more). It explains why each person was flagged and suggests a thoughtful first reply. A person reviews every message. **Nothing is sent automatically:** an approved reply is copied to the clipboard, the original post opens, and the reviewer posts it there themselves.

It uses only public data through official APIs: Bluesky search, YouTube comments and Mastodon hashtag timelines. There is no scraping.

## How it works

Keywords are only seeds. The core is a **signal engine**: an LLM reads each post and decides whether its *author* is in a life moment, even when the keyword never appears ("finally got the keys today" is a home purchase). Signals are scored and added up per person, so several weak posts from one author can make a strong lead.

```
Seeds (your keywords + the taxonomy phrase bank)
  -> Source adapters      Bluesky, YouTube comments, Mastodon hashtags
  -> Normalize + dedupe   one post shape, unique on (platform, externalId)
  -> Pre-filter           cheap rules: language, length, brand, news and bot patterns
  -> Signal extraction    LLM, validated with zod: type, tier, subject, timing, evidence, confidence
  -> Store only signals   posts with no signal are never stored
  -> Person aggregation   signals merged per author
  -> Scoring              tier x event weight x confidence x recency x subject
  -> Review queue         ranked people, evidence highlighted
  -> Draft                LLM, tone rules checked in code, gentle and product-free for sensitive posts
  -> Human review         approve / edit / reject / do not contact, then copy and open the post
```

Product rules built in:

- Only the author's own events count. "My sister had a baby" is not a lead.
- Health conditions are excluded at extraction.
- Grief, divorce and other difficult news get a "sensitive" badge and a supportive draft with no product mention.
- First messages never pitch insurance and always say the sender works at Amanet.
- Stored data is deleted after 30 days. Rejected people are deleted at once. "Do not contact" is remembered and stops that author from becoming a lead again.
- English posts only for now.
- If a source fails or is rate-limited, recorded fixtures are used and shown with a "recorded data" badge.

On the eval set (71 labeled posts, `npm run eval`), the engine scored precision 1.00, recall 0.96 and precision@20 1.00. Keywords alone scored 0.43, 0.83 and 0.55 (D38).

## Running it locally

Needs Node.js 22 or newer and a Postgres database (the app uses [Neon](https://neon.tech)).

```bash
npm install
cp .env.example .env.local   # then fill it in, see below
npm run db:migrate           # create the tables
npm run dev                  # http://localhost:3000
```

Log in with any name (it goes in the audit log) and `APP_PASSWORD`. Then type keywords and press **Fetch fresh**, or wait for the daily collector.

To try it without any API keys for the sources, set `USE_FIXTURES=true`: searches read the recorded data in `fixtures/`. Signal extraction and drafts still need a Groq or Gemini key.

### Environment variables

All of them are listed in [`.env.example`](.env.example). Keys go in `.env.local`, which is never committed.

| Variable | Needed | What it is |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string |
| `APP_PASSWORD` | yes | The shared team password. Make it long and random: `openssl rand -base64 24` |
| `SESSION_SECRET` | yes | Signs the session cookie, 32+ characters: `openssl rand -hex 32` |
| `CRON_SECRET` | for crons | Protects `/api/cron/*`, 32+ characters. Vercel Cron sends it automatically |
| `GROQ_API_KEY`, `GROQ_MODEL` | yes | Primary LLM (free tier) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | optional | Fallback LLM when Groq is rate-limited |
| `LLM_PROVIDER`, `LLM_FALLBACK_PROVIDER` | optional | `groq` / `gemini` by default, fallback can be `none` |
| `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` | recommended | Without them Bluesky search is anonymous and returns the first page only |
| `YOUTUBE_API_KEY` | optional | YouTube Data API v3. Without it YouTube searches fail and show recorded data |
| `MASTODON_INSTANCES` | optional | Comma-separated instances, no login needed |
| `DRAFT_SIGNOFF` | optional | The sign-off added to drafts, for example "Arta from Amanet". Default: the reviewer's name plus "from Amanet" |
| `USE_FIXTURES` | optional | `true` reads recorded data instead of live APIs |

### Commands

```bash
npm run dev          # dev server
npm run test         # unit tests (Vitest)
npm run typecheck    # Next route types + tsc
npm run lint         # ESLint
npm run build        # production build
npm run db:generate  # new migration after changing src/lib/db/schema.ts
npm run db:migrate   # apply migrations
npm run eval         # engine vs keyword baseline (calls the real LLM)
npm run fixtures:bluesky | fixtures:youtube | fixtures:mastodon   # re-record fixtures, pseudonymized
```

Run the daily collector by hand:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/collect
```

## Deployment

The app is hosted on Vercel, and a push to `main` deploys it. Set the same variables in the Vercel project. `vercel.json` schedules two crons:

- `/api/cron/retention` at 03:00 UTC deletes data older than 30 days.
- `/api/cron/collect` at 06:00 UTC searches two event types from the phrase bank, in rotation.

Each cron run is written to the audit log (`/audit`) with its counts, since Vercel's Hobby plan keeps logs for about an hour.

## Code map

| Path | What is there |
| --- | --- |
| `src/config/` | Everything tunable: signal taxonomy, weights, prompts, tone rules, sources, collector, login limit |
| `src/lib/sources/` | One adapter per platform, plus the recorded-data fallback |
| `src/lib/pipeline/` | `ingest()` and its steps: expand, pre-filter, extract, persist, score, draft, collect, retention |
| `src/lib/llm/` | A small provider interface over Groq and Gemini, plain `fetch`, no SDK |
| `src/lib/db/` | Drizzle schema and every query |
| `src/app/` | Pages (search, lead detail, audit), API routes and Server Actions |
| `tests/`, `eval/` | Unit tests with fixtures, and the labeled eval set |

More detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Every trade-off and its reason: [`docs/DECISIONS.md`](docs/DECISIONS.md). Build order and status: [`docs/PLAN.md`](docs/PLAN.md).

## Known limits

- **Small free-tier budgets** (D27). Groq handles about 650 posts a day and Gemini 20 requests a day. The collector sends at most 48 posts a day to the LLM. YouTube search costs 100 of its 10,000 daily quota units per query, so it is left out of the collector.
- **Coverage.** Bluesky, YouTube comments and Mastodon hashtags only. Mastodon has no full-text search without a login. Facebook, Instagram, Threads, Reddit and X are not covered (official access needs app review or payment, D39).
- **Answers vary a little between runs**, since the LLM is not fully deterministic (D24).
- **Login** is one shared password, limited to 10 attempts per IP per 15 minutes (D41). A team behind one IP shares that limit.
- **Dev and production share one database** for now (D20).
- **English only** (D26).
