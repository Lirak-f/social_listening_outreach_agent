// The search page: "Find new leads" on top, then the ranked lead list read from the database.

import { sourcesConfig } from "@/config/sources";
import { FetchFresh } from "@/components/leads/fetch-fresh";
import { FilterBar } from "@/components/leads/filter-bar";
import { LeadEmptyState } from "@/components/leads/lead-empty-state";
import { LeadList } from "@/components/leads/lead-list";
import { PageHeader } from "@/components/ui/page-header";
import { listLeadRows } from "@/lib/db/queries";
import { LeadSearchParams, buildLeads, emptyReason, filterLeads } from "@/lib/leads";
import { isSourceAvailable } from "@/lib/sources";
import { SOURCE_PLATFORMS } from "@/lib/sources/types";
import { pluralize } from "@/lib/utils/format";

export default async function Home({ searchParams }: PageProps<"/">) {
  const filters = LeadSearchParams.parse(await searchParams);
  const now = new Date();
  const leads = buildLeads(await listLeadRows({ platform: filters.source }), now);
  const leadFilters = { type: filters.type, includeBelowThreshold: !!filters.all };
  const { shown, total } = filterLeads(leads, leadFilters);
  const empty = emptyReason(leads, leadFilters);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Leads"
        description="People publicly sharing a life moment, strongest first. You review every message; nothing is sent automatically."
      />

      <FetchFresh
        sources={SOURCE_PLATFORMS.filter((p) => isSourceAvailable(p))}
        defaultSources={sourcesConfig.defaultSources}
      />

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterBar filters={filters} />
          {!empty && (
            <p className="text-[13px] text-ink-faint">
              {shown.length < total ? `Top ${shown.length} of ${pluralize(total, "person", "people")}` : pluralize(total, "person", "people")}
            </p>
          )}
        </div>
        {empty ? <LeadEmptyState reason={empty} filters={filters} /> : <LeadList leads={shown} now={now} />}
      </section>
    </div>
  );
}
