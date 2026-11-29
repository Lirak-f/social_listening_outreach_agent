// The search page: "Fetch fresh" on top, then the ranked lead list read from the database.
// Filters are plain URL parameters (?type=new_baby&source=bluesky&all=1), so a filtered view
// can be bookmarked and the form works without JavaScript.

import Link from "next/link";
import { z } from "zod";
import { scoringConfig } from "@/config/scoring";
import { SIGNAL_TYPE_IDS, getSignalType, leadSignalTypes } from "@/config/signals";
import { sourcesConfig } from "@/config/sources";
import { listLeadRows } from "@/lib/db/queries";
import { buildLeads, filterLeads, type Lead } from "@/lib/leads";
import { isSourceAvailable } from "@/lib/sources";
import { PLATFORMS } from "@/lib/sources/types";
import { AppHeader } from "./app-header";
import { FetchFresh } from "./fetch-fresh";
import { Badge, Highlighted, formatDate } from "./lead-ui";

// Unknown or empty values are ignored rather than shown as an error.
const Filters = z.object({
  type: z.enum(SIGNAL_TYPE_IDS).optional().catch(undefined),
  source: z.enum(PLATFORMS).optional().catch(undefined),
  all: z.literal("1").optional().catch(undefined),
});

export default async function Home({ searchParams }: PageProps<"/">) {
  const filters = Filters.parse(await searchParams);
  const now = new Date();
  const leads = buildLeads(await listLeadRows({ platform: filters.source }), now);
  const { shown, total } = filterLeads(leads, { type: filters.type, includeBelowThreshold: !!filters.all });

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12">
      <AppHeader />
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        Find public posts about life moments. A person reviews every message. Nothing is sent
        automatically.
      </p>
      <FetchFresh
        // "manual" is the import form, not something to search.
        sources={PLATFORMS.filter((p) => p !== "manual" && isSourceAvailable(p))}
        defaultSources={sourcesConfig.defaultSources}
      />

      <section className="mt-10">
        <h2 className="text-lg font-semibold">Leads</h2>
        <FilterForm filters={filters} />
        <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
          {total === 0
            ? "No leads match. Try Fetch fresh, or show people below the threshold."
            : `Showing ${shown.length} of ${total}, highest score first.`}{" "}
          Scores use today&apos;s recency, so they drop as posts get older.
        </p>
        <ul className="mt-4 flex flex-col gap-3">
          {shown.map((lead) => (
            <LeadItem key={lead.id} lead={lead} />
          ))}
        </ul>
      </section>
    </main>
  );
}

function FilterForm({ filters }: { filters: z.infer<typeof Filters> }) {
  const selectClass =
    "rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900";
  return (
    <form method="get" className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-1.5">
        Event
        <select name="type" defaultValue={filters.type ?? ""} className={selectClass}>
          <option value="">All events</option>
          {leadSignalTypes().map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5">
        Source
        <select name="source" defaultValue={filters.source ?? ""} className={selectClass}>
          <option value="">All sources</option>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" name="all" value="1" defaultChecked={!!filters.all} />
        Show below the threshold ({scoringConfig.leadThreshold})
      </label>
      <button type="submit" className="rounded-md border border-zinc-300 px-3 py-1 dark:border-zinc-700">
        Filter
      </button>
    </form>
  );
}

function LeadItem({ lead }: { lead: Lead }) {
  // The strongest signal's post and quote, as a preview. The detail page shows everything.
  const strongest = lead.posts
    .flatMap((post) => post.signals.map((signal) => ({ post, signal })))
    .sort((a, b) => b.signal.breakdown.score - a.signal.breakdown.score)[0];
  return (
    <li className={`rounded-md border p-3 ${lead.isLead ? "border-zinc-300 dark:border-zinc-700" : "border-zinc-200 opacity-70 dark:border-zinc-800"}`}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-zinc-500">
        <span className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          {lead.score.toFixed(2)}
        </span>
        <Link href={`/leads/${lead.id}`} className="font-medium text-zinc-800 underline dark:text-zinc-200">
          {lead.displayName ?? lead.handle}
        </Link>
        <span>@{lead.handle}</span>
        <span>{lead.platform}</span>
        <span>{lead.eventTypes.map((t) => getSignalType(t)?.label ?? t).join(", ")}</span>
        {!lead.isLead && <span>below threshold</span>}
        {lead.status !== "new" && <Badge kind="neutral">{lead.status}</Badge>}
        {lead.fromFixture && <Badge kind="recorded">recorded data</Badge>}
        {lead.sensitive && <Badge kind="sensitive">sensitive</Badge>}
        {lead.doNotContact && <Badge kind="dnc">do not contact</Badge>}
      </div>
      {strongest && (
        <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-sm">
          <Highlighted text={strongest.post.text} quotes={strongest.post.signals.map((s) => s.evidence)} />
        </p>
      )}
      <p className="mt-1 text-xs text-zinc-500">
        {lead.posts.length} {lead.posts.length === 1 ? "post" : "posts"}, latest {formatDate(lead.lastSignalAt)}
      </p>
    </li>
  );
}
