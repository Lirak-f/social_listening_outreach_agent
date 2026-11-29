"use client";

// Phase 1 "Fetch fresh" form: send keywords to /api/ingest and list the new posts it found.
// Phase 3 replaces the post list with the ranked lead list.

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { IngestResponseJson } from "./api/ingest/response";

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

export function FetchFresh() {
  const [keywords, setKeywords] = useState('"got the keys", "we\'re expecting"');
  const [state, setState] = useState<State>({ kind: "idle" });
  const router = useRouter();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ kind: "loading" });
    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ queries: splitKeywords(keywords), sources: ["bluesky"] }),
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
    } catch {
      // fetch() itself failed: offline, DNS, or the server is down.
      setState({ kind: "error", message: "Could not reach the server." });
    }
  }

  return (
    <section className="mt-8">
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <label htmlFor="keywords" className="text-sm font-medium">
          Keywords or hashtags (comma-separated, quotes for exact phrases)
        </label>
        <textarea
          id="keywords"
          value={keywords}
          onChange={(e) => setKeywords(e.target.value)}
          rows={2}
          className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        />
        <button
          type="submit"
          disabled={state.kind === "loading" || splitKeywords(keywords).length === 0}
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
  return (
    <div className="mt-6">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {result.fetched} fetched, {result.duplicates} duplicates, {result.alreadySeen} seen before,{" "}
        <strong className="text-zinc-900 dark:text-zinc-100">{result.posts.length} new</strong>. Nothing
        is stored until signal extraction exists (Phase 2).
      </p>

      {result.errors.map((e, i) => (
        <p key={i} className="mt-2 text-sm text-amber-700 dark:text-amber-300">
          {e.platform}
          {e.query ? ` "${e.query}"` : ""}: {e.rateLimited ? "rate limited. " : ""}
          {e.message}
        </p>
      ))}

      <ul className="mt-4 flex flex-col gap-3">
        {result.posts.map((post) => (
          <li key={`${post.platform}:${post.externalId}`} className="rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-zinc-500">
              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                {post.author.displayName ?? post.author.handle}
              </span>
              <span>@{post.author.handle}</span>
              <span>{new Date(post.postedAt).toLocaleString()}</span>
              <span>{post.platform}</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">{post.text}</p>
            <a href={post.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs underline">
              Open original post
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
