"use client";

// "Find new leads" (the "Fetch fresh" button): send keywords to /api/ingest, show a summary of
// the run, then refresh the page so the lead list below (read from the database) includes
// what this run stored.

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { IngestResponseJson } from "@/app/api/ingest/response";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Checkbox, Textarea } from "@/components/ui/field";
import { SearchIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { sourcesConfig } from "@/config/sources";
import type { Platform, SourcePlatform } from "@/lib/sources/types";
import { readJsonBody } from "@/lib/utils/http";
import { splitKeywords } from "@/lib/utils/keywords";
import { platformLabel } from "@/lib/utils/labels";
import { IngestSummary } from "./ingest-summary";

// What to know about a source before choosing it.
const SOURCE_HINTS: Partial<Record<SourcePlatform, string>> = {
  youtube: "about 100 searches a day",
  mastodon: "hashtags only",
};

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; result: IngestResponseJson };

export function FetchFresh({ sources, defaultSources }: { sources: SourcePlatform[]; defaultSources: Platform[] }) {
  const [keywords, setKeywords] = useState(sourcesConfig.defaultKeywords.map((k) => `"${k}"`).join(", "));
  const [chosen, setChosen] = useState<Platform[]>(sources.filter((s) => defaultSources.includes(s)));
  const [state, setState] = useState<State>({ kind: "idle" });
  const router = useRouter();
  const canSubmit = state.kind !== "loading" && splitKeywords(keywords).length > 0 && chosen.length > 0;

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
      const json = await readJsonBody<IngestResponseJson & { error?: string }>(res);
      if (!res.ok || !json) {
        setState({ kind: "error", message: json?.error ?? `Request failed (HTTP ${res.status}).` });
        return;
      }
      setState({ kind: "done", result: json });
      router.refresh(); // re-render the Server Component list with the newly stored leads
    } catch {
      // fetch() itself failed: offline, DNS, or the server is down.
      setState({ kind: "error", message: "Could not reach the server." });
    }
  }

  function toggleSource(source: Platform, on: boolean) {
    setChosen(on ? [...chosen, source] : chosen.filter((s) => s !== source));
  }

  return (
    <Card>
      <CardHeader
        title="Find new leads"
        description="Search public posts for life moments. Separate keywords with commas; phrases are searched as exact phrases."
      />
      <CardBody>
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <Textarea
            aria-label="Keywords or hashtags"
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            rows={2}
            placeholder='"got the keys", #newborn, closing day'
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <fieldset className="flex flex-wrap gap-2">
              <legend className="sr-only">Sources</legend>
              {sources.map((source) => (
                <label
                  key={source}
                  className="flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-line-strong bg-surface px-2.5 text-[13px] text-ink-muted transition-colors hover:bg-subtle has-checked:border-accent/40 has-checked:bg-accent-soft has-checked:text-ink"
                >
                  <Checkbox checked={chosen.includes(source)} onChange={(e) => toggleSource(source, e.target.checked)} />
                  {platformLabel(source)}
                  {SOURCE_HINTS[source] && <span className="text-xs text-ink-faint">({SOURCE_HINTS[source]})</span>}
                </label>
              ))}
            </fieldset>
            <Button type="submit" variant="primary" disabled={!canSubmit}>
              <SearchIcon />
              {state.kind === "loading" ? "Searching…" : "Search"}
            </Button>
          </div>
        </form>

        {state.kind === "loading" && (
          <p role="status" className="mt-3 text-[13px] text-ink-muted">
            Searching and reading posts. This can take a minute.
          </p>
        )}
        {state.kind === "error" && (
          <Notice tone="danger" className="mt-4">
            {state.message}
          </Notice>
        )}
        {state.kind === "done" && <IngestSummary result={state.result} />}
      </CardBody>
    </Card>
  );
}
