![Social Listening Outreach Agent](assets/header.svg)

# Social Listening Outreach Agent

Almost nobody posts "I need life insurance". People post "finally got the keys today", "36 weeks and counting" or "first Christmas without my dad". These are the moments when a family's need for protection changes, and people share them in public every day. Keyword search is a poor way to find them. On our labeled test set of 71 posts, plain keyword matching flagged 27 posts that were not leads, so fewer than half of its hits were real (precision 0.43). It was fooled by other people's news, video games, housing headlines and ads.

Social Listening Outreach Agent is a web app for a life insurance team. It reads public posts from Bluesky, YouTube comments and Mastodon, and a **signal engine** decides whether the *author* is going through a life moment, even when the keyword never appears. Signals add up per person, so several small hints from one author can make a strong lead. For each lead it shows the exact words that triggered it and suggests a warm first reply that responds to what the person said, with no sales pitch. A person reviews every message. **Nothing is sent automatically:** the reviewer copies the approved reply, the original post opens, and they post it themselves. On the same test set, the engine scored precision 1.00 and recall 0.96, and all of its top 20 leads were real.

# Technologies

Here is how the pieces connect. A reviewer uses the app in the browser, Vercel Cron starts the scheduled jobs, and the app reads public posts, asks the LLM about them and keeps only the signals in Neon Postgres. No arrow goes from the app to the platforms: the reviewer posts each reply by hand.

![Diagram: a reviewer uses the Next.js app on Vercel in the browser; Vercel Cron starts it daily; the app reads Bluesky, YouTube and Mastodon, calls Groq with Gemini as fallback and stores signals in Neon Postgres; the reviewer posts replies by hand](assets/architecture.svg)

Inside the app, two things start a run: the daily cron job and the **Fetch fresh** button. Both call the same `ingest()` function, so scheduled and on-demand searches behave the same way.

![Diagram: cron and Fetch fresh run ingest (sources, normalize, pre-filter, LLM extraction, Postgres); stored signals are scored per person, reviewed, drafted and approved by a person](assets/diagram.svg)

## Back-End

### ▲ Next.js on Vercel

The whole app is one [Next.js 16](https://nextjs.org/) project with the App Router, hosted on [Vercel](https://vercel.com/). Route Handlers serve "Fetch fresh" (`/api/ingest`) and the two cron jobs, Server Actions handle every review button, and `src/proxy.ts` (Next.js 16's name for middleware) keeps every page behind the team login. A push to `main` deploys.

[Vercel Cron](https://vercel.com/docs/cron-jobs) runs the daily collector at 06:00 UTC and the retention job at 03:00 UTC. The Hobby plan allows one run a day, which suits life events: nobody needs a new-home post within the hour. Vercel keeps runtime logs for only about an hour on that plan, so every cron run also writes its counts to the app's audit log.

### 🦋 Bluesky

Bluesky is the main source. Its official [`app.bsky.feed.searchPosts`](https://docs.bsky.app/docs/api/app-bsky-feed-search-posts) API is free with an app password and searches all public posts. We found that it matches the separate words of an unquoted phrase: of 50 results for `got the keys`, only 7 contained the phrase, against 46 of 50 for `"got the keys"`. So every multi-word phrase is sent in quotes, and the LLM budget is not wasted on loose matches.

### ▶️ YouTube Data API

People rarely announce a pregnancy in a search-friendly way, but they do in the comments under "pregnancy announcement" or "first time home buyer tips" videos. The [YouTube Data API v3](https://developers.google.com/youtube/v3) finds 5 videos per query (`search.list`, 100 quota units) and reads their newest comments (`commentThreads.list`, 1 unit). Search is the scarce call, at about 100 a day, so the daily collector leaves YouTube out and it runs only when a reviewer asks for it.

### 🐘 Mastodon

Mastodon's [hashtag timelines](https://docs.joinmastodon.org/methods/timelines/#tag) are public and need no login, while full-text search does. So a query becomes hashtags: "got the keys" turns into #newhome, #firsthome and #homeowner. We skip every author who opted out of search (`noindex` or `indexable: false`), which was 9 to 12 of every 40 posts. That costs data, but collecting posts for outreach goes beyond discovery, and those authors said no.

### 🧠 Groq and Gemini

Signal extraction and drafts run on free LLM tiers: [Groq](https://console.groq.com/) first (`openai/gpt-oss-120b`), [Gemini](https://ai.google.dev/) as a fallback when Groq is rate-limited. Both speak the OpenAI chat format, so one small `fetch` function in `src/lib/llm/` serves both, with no SDK. Groq comes first because the posts are personal (babies, grief, divorce): Groq is reported not to train on API data, while Gemini's free tier may use prompts to improve Google's products.

Every reply is checked with [zod](https://zod.dev/), and every signal must quote its evidence word for word from the post. A quote the code cannot find in the post is dropped, which catches invented evidence. The free tiers are small (Groq handles about 650 posts a day), so a cheap rule-based pre-filter drops bots, ads, news and spam before any LLM call.

### 🗄️ Neon Postgres and Drizzle

Data lives in [Neon](https://neon.tech/) serverless Postgres, through [Drizzle ORM](https://orm.drizzle.team/) and its SQL migrations. Neon's HTTP driver suits serverless functions, and `db.batch()` gives us transactions. We store the minimum: posts with no signal are never stored, only their ids so they are skipped next time. Everything else is deleted after 30 days, and a rejected person is deleted at once. A "do not contact" choice lives in its own table, so it outlasts the person's data. The login rate limit is kept here too, as hashed IPs that expire after 15 minutes.

### 🧪 Vitest

[Vitest](https://vitest.dev/) runs 216 unit tests on scoring, the pre-filter, the source adapters, the routes and the login. Adapter tests run on recorded API responses, which are pseudonymized when they are recorded, since the repository is public. `npm run eval` runs the real LLM on the labeled test set and compares the engine with keyword matching, through its own Vitest config so `npm test` never spends LLM budget.

## Front-End

### ⚛️ React 19 and Server Components

Pages are React Server Components that read the database directly. Scores are computed when the page is read, with today's date, because a score decays as posts get older: the ranking, the score and its breakdown always agree. Filters are plain URL parameters, so a filtered view can be bookmarked and works without JavaScript. Client components are used only where the browser is needed: the Fetch fresh form, the draft editor and the copy-and-open button.

### 🎨 Tailwind CSS

The UI uses [Tailwind CSS 4](https://tailwindcss.com/) and no component library. A small design system in `src/components/ui/` (buttons, badges, cards, form fields, notices) sits on color tokens in `src/app/globals.css`, in a light, Attio-like style (D42). The screens are small (a lead list, a lead page, an audit log), and plain Tailwind keeps every line readable.

### 🧑‍💻 Git and GitHub

We kept the codebase small and explainable: small commits in the conventional commit format (`feat(sources): add Bluesky adapter`), and settings in `src/config/` rather than in code. Every real trade-off has an entry in [`docs/DECISIONS.md`](docs/DECISIONS.md), 41 so far. Each says what we decided, why, and what else we considered. The repository is public, so it holds no secrets and no real personal data.

# Scripts

To try the app, log in at https://social-listening-outreach-agent.vercel.app (ask the team for the password) or [run it locally](#run-it-yourself). Type keywords into **Fetch fresh**, for example `"got the keys", "we're expecting", #newhome`, and open a lead to see its evidence and write a draft.

The posts below are made up. They show what the engine is built to decide, and each kind is covered by the labeled test set. LLM answers vary a little between runs.

## Home purchase

> Finally got the keys today! Three years of saving.

**Lead:** home purchase, tier 3 (implied). "Buy a house" never appears in the post.

## New baby

> Nursery's finally done. 36 weeks tomorrow and I can't sit still.

**Lead:** new baby, tier 3 (implied).

## Someone else's baby

> My sister had her baby last night, I'm an auntie!

**Not a lead:** the author is not the subject. The sister has the new need, not the person posting.

## A house in a game

> Finally bought the big house in Animal Crossing, my villagers are thrilled

**Not a lead:** fiction. Keyword matching flags this kind of post. The engine does not.

## Grief

> First Christmas without my dad. Miss you every day.

**Lead, marked sensitive:** loss of a parent. The suggested draft offers condolence only, with no product mention.

## Asking directly

> Honest question for parents: do I need life insurance now that we have a kid?

**Strongest kind of lead:** direct intent, tier 1. The first reply still answers the person, not with a pitch.

## Health

> Just got my diagnosis back, starting treatment next week.

**Never a lead:** health conditions are excluded at extraction.

# Run it yourself

Needs Node.js 22 or newer and a Postgres database ([Neon](https://neon.tech/) has a free tier).

```bash
npm install
cp .env.example .env.local   # then fill it in, see below
npm run db:migrate           # create the tables
npm run dev                  # http://localhost:3000
```

Log in with any name (it goes in the audit log) and `APP_PASSWORD`. To try it without source API keys, set `USE_FIXTURES=true`: searches then read the recorded data in `fixtures/`. Extraction and drafts still need a Groq or Gemini key.

| Variable | Needed | What it is |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string |
| `APP_PASSWORD` | yes | The shared team password. Make it long and random: `openssl rand -base64 24` |
| `SESSION_SECRET` | yes | Signs the session cookie, 32+ characters: `openssl rand -hex 32` |
| `CRON_SECRET` | for crons | Protects `/api/cron/*`, 32+ characters. Vercel Cron sends it automatically |
| `GROQ_API_KEY`, `GROQ_MODEL` | yes | Primary LLM (free tier) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | optional | Fallback LLM when Groq is rate-limited |
| `LLM_PROVIDER`, `LLM_FALLBACK_PROVIDER` | optional | `groq` and `gemini` by default. The fallback can be `none` |
| `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` | recommended | Without them, Bluesky search is anonymous and returns the first page only |
| `YOUTUBE_API_KEY` | optional | YouTube Data API v3. Without it, YouTube searches fail and show recorded data |
| `MASTODON_INSTANCES` | optional | Comma-separated instances, no login needed |
| `DRAFT_SIGNOFF` | optional | The sign-off added to drafts, for example "Arta from Amanet". Default: the reviewer's name plus "from Amanet" |
| `USE_FIXTURES` | optional | `true` reads recorded data instead of the live APIs |

```bash
npm run test         # unit tests
npm run typecheck    # Next route types + tsc
npm run lint         # ESLint
npm run build        # production build
npm run db:generate  # new migration after changing src/lib/db/schema.ts
npm run eval         # engine vs keyword baseline (calls the real LLM)
npm run fixtures:bluesky | fixtures:youtube | fixtures:mastodon   # re-record fixtures, pseudonymized
curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/collect   # run the collector by hand
```

More detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) covers the design, [`docs/DECISIONS.md`](docs/DECISIONS.md) every trade-off, [`docs/SIGNAL_TAXONOMY.md`](docs/SIGNAL_TAXONOMY.md) the life events and their weights, and [`docs/PLAN.md`](docs/PLAN.md) the build order.

# Known limits

- **Small free-tier budgets.** Groq handles about 650 posts a day and Gemini 20 requests a day. The collector sends at most 48 posts a day to the LLM, which is a small sample of what is posted. A paid tier would lift this without code changes.
- **Coverage.** Only Bluesky, YouTube comments and Mastodon hashtags. Facebook, Instagram, Threads, Reddit and X are left out because their terms forbid scraping, or official access needs app review or payment.
- **English only** for now. An Albanian phrase bank is drafted in the taxonomy doc.
- **Answers vary a little between runs**, since the LLM is not fully deterministic.
- **One shared login**, limited to 10 attempts per IP per 15 minutes. A team behind one office IP shares that limit.
- **One database** for development and production.
