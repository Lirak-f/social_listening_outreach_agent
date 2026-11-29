"use client";

// "Fetch fresh" form: send keywords to /api/ingest, show a summary of the run, then refresh the
// page so the lead list below (read from the database) includes what this run stored.

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Platform, SourcePlatform } from "@/lib/sources/types";
import type { IngestResponseJson } from "./api/ingest/response";

const SOURCE_LABELS: Record<SourcePlatform, string> = {
  bluesky: "Bluesky",
  youtube: "YouTube comments (about 100 searches a day)",
  mastodon: "Mastodon (hashtags only)",
};

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; result: IngestResponseJson };

// Keywords are comma- or newline-separated. Quotes are kept: "got the keys" is a phrase search.
function splitKeywords(input: string): string[] {
  return input.split(/[,\n]/).map((k) => k.trim()).filter(Boolean);
}

// Error pages from the platform (a Vercel timeout, for example) are HTML, not JSON.
async function readJson(res: Response): Promise<{ error?: string } | null> {
  try {
    return JSON.parse(await res.text());
  } catch {
    return null;
  }
}

export function FetchFresh({ sources, defaultSources }: { sources: SourcePlatform[]; defaultSources: Platform[] }) {
  const [keywords, setKeywords] = useState('"got the keys", "we\'re expecting"');
  const [chosen, setChosen] = useState<Platform[]>(
    sources.filter((s) => defaultSources.includes(s)),
  );
  const [state, setState] = useState<State>({ kind: "idle" });
  const router = useRouter();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ kind: "loading" });
    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ queries: splitKeywords(keywords), sources: chosen }),
      });
      // The session expired while the page was open: go and log in again.
      if (res.status === 401) {
        router.push("/login?next=/");
        return;
      }
      const json = await readJson(res);
      if (!res.ok || !json) {
        setState({ kind: "error", message: json?.error ?? `Request failed (HTTP ${res.status}).` });
        return;
      }
      setState({ kind: "done", result: json as IngestResponseJson });
      router.refresh(); // re-render the Server Component list with the newly stored leads
    } catch {
      // fetch() itself failed: offline, DNS, or the server is down.
      setState({ kind: "error", message: "Could not reach the server." });
    }
  }

  return (
    <section className="mt-8">
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <label htmlFor="keywords" className="text-sm font-medium">
          Keywords or hashtags, comma-separated. Phrases like got the keys are searched as exact phrases.
        </label>
        <textarea
          id="keywords"
          value={keywords}
          onChange={(e) => setKeywords(e.target.value)}
          rows={2}
          className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        />
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <legend className="sr-only">Sources</legend>
          {sources.map((source) => (
            <label key={source} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={chosen.includes(source)}
                onChange={(e) =>
                  setChosen(e.target.checked ? [...chosen, source] : chosen.filter((s) => s !== source))
                }
              />
              {SOURCE_LABELS[source]}
            </label>
          ))}
        </fieldset>
        <button
          type="submit"
          disabled={state.kind === "loading" || splitKeywords(keywords).length === 0 || chosen.length === 0}
          className="self-start rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {state.kind === "loading" ? "Fetching…" : "Fetch fresh"}
        </button>
      </form>

      {state.kind === "error" && (
        <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          {state.message}
        </p>
      )}

      {state.kind === "done" && <Results result={state.result} />}
    </section>
  );
}

function Results({ result }: { result: IngestResponseJson }) {
  const dropped = Object.values(result.prefilterDropped).reduce((sum, n) => sum + (n ?? 0), 0);
  const leads = result.people.filter((p) => p.isLead);
  return (
    <div className="mt-6">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {result.fetched} fetched, {result.duplicates} duplicates, {result.alreadySeen} seen before,{" "}
        {result.newPosts} new.{" "}
        {result.doNotContact > 0 && `${result.doNotContact} skipped (do not contact). `}
        {dropped} dropped by the pre-filter, {result.analyzed} analyzed.{" "}
        <strong className="text-zinc-900 dark:text-zinc-100">
          {leads.length} {leads.length === 1 ? "lead" : "leads"} in this run
        </strong>
        {result.people.length > leads.length && `, ${result.people.length - leads.length} below the threshold`}.
        {result.stored && ` Stored ${result.stored.posts} posts with signals.`}
      </p>

      {result.storeError && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {result.storeError}
        </p>
      )}

      {result.recordedPosts > 0 && (
        <p role="status" className="mt-2 rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-100">
          {result.recordedPosts} posts are recorded data, not live: the live source failed or recorded mode
          (USE_FIXTURES) is on. They are marked &quot;recorded data&quot; in the list. Their author names are
          pseudonyms, so their links do not open real posts.
        </p>
      )}
      {result.llmFailed > 0 && (
        <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
          {result.llmFailed} posts could not be analyzed (the AI provider failed, is rate limited, or has no API key).
        </p>
      )}
      {result.notAnalyzed > 0 && (
        <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
          {result.notAnalyzed} posts were over this run&apos;s limit and were not analyzed.
        </p>
      )}
      {result.errors.map((e, i) => (
        <p key={i} className="mt-2 text-sm text-amber-700 dark:text-amber-300">
          {e.platform}
          {e.query ? ` "${e.query}"` : ""}: {e.rateLimited ? "rate limited. " : ""}
          {e.message}
          {e.usedRecordedData ? " Showing recorded data instead." : ""}
        </p>
      ))}
    </div>
  );
}
