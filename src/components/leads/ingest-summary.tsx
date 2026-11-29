// What one "Find new leads" run did: the few numbers that matter on top, anything that went
// wrong as a notice, and the full breakdown folded away under "Run details".

import type { IngestResponseJson } from "@/app/api/ingest/response";
import { Notice } from "@/components/ui/notice";
import { pluralize } from "@/lib/utils/format";
import { platformLabel } from "@/lib/utils/labels";

export function IngestSummary({ result }: { result: IngestResponseJson }) {
  const leads = result.people.filter((p) => p.isLead).length;
  const weak = result.people.length - leads;
  const dropped = Object.values(result.prefilterDropped).reduce((sum, n) => sum + (n ?? 0), 0);

  const headline = [
    { label: "Posts found", value: result.fetched },
    { label: "New", value: result.newPosts },
    { label: "Read by AI", value: result.analyzed },
    { label: "Leads", value: leads },
  ];
  const details = [
    `${result.duplicates} duplicates`,
    `${result.alreadySeen} seen in earlier runs`,
    result.doNotContact > 0 && `${result.doNotContact} skipped (do not contact)`,
    `${dropped} filtered out as noise`,
    weak > 0 && pluralize(weak, "weak match", "weak matches"),
    result.stored && `${pluralize(result.stored.posts, "post")} stored`,
  ].filter(Boolean);

  return (
    <div className="mt-4 border-t border-line pt-4">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {headline.map((stat) => (
          <div key={stat.label} className="rounded-lg bg-subtle px-3 py-2">
            <dt className="text-xs text-ink-faint">{stat.label}</dt>
            <dd className="text-base font-semibold text-ink tabular-nums">{stat.value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-3 flex flex-col gap-2">
        {result.storeError && <Notice tone="danger">{result.storeError}</Notice>}
        {result.recordedPosts > 0 && (
          <Notice tone="info" title={`${pluralize(result.recordedPosts, "post is", "posts are")} recorded data, not live`}>
            The live source failed or recorded mode (USE_FIXTURES) is on. They are marked &quot;Recorded data&quot;
            in the list, and their author names are pseudonyms, so their links do not open real posts.
          </Notice>
        )}
        {result.llmFailed > 0 && (
          <Notice tone="warning">
            {pluralize(result.llmFailed, "post")} could not be read: the AI provider failed, is rate limited, or has
            no API key. They are tried again next run.
          </Notice>
        )}
        {result.notAnalyzed > 0 && (
          <Notice tone="warning">
            {pluralize(result.notAnalyzed, "post")} went over this run&apos;s limit and will be read in a later run.
          </Notice>
        )}
        {result.errors.map((e, i) => (
          <Notice key={i} tone="warning">
            {platformLabel(e.platform)}
            {e.query ? ` "${e.query}"` : ""}: {e.rateLimited ? "rate limited. " : ""}
            {e.message}
            {e.usedRecordedData ? " Showing recorded data instead." : ""}
          </Notice>
        ))}
      </div>

      <details className="mt-3 text-[13px] text-ink-muted">
        <summary className="cursor-pointer select-none text-ink-faint hover:text-ink">Run details</summary>
        <p className="mt-1">{details.join(" · ")}.</p>
      </details>
    </div>
  );
}
