// The search page: "Find new leads" on top, then the ranked lead list read from the database.

import { sourcesConfig } from "@/config/sources";
import { FetchFresh } from "@/components/leads/fetch-fresh";
import { FilterBar } from "@/components/leads/filter-bar";
import { LeadEmptyState } from "@/components/leads/lead-empty-state";
import { LeadList } from "@/components/leads/lead-list";
import { PageHeader } from "@/components/ui/page-header";
import { listLeadRows } from "@/lib/db/queries";
import { DEFAULT_LEAD_SORT, LeadSearchParams, buildLeads, emptyReason, filterLeads } from "@/lib/leads";
import { isSourceAvailable } from "@/lib/sources";
import { SOURCE_PLATFORMS } from "@/lib/sources/types";
import { pluralize } from "@/lib/utils/format";

export default async function Home({ searchParams }: PageProps<"/">) {
  const filters = LeadSearchParams.parse(await searchParams);
  const now = new Date();
  const leads = buildLeads(await listLeadRows({ platform: filters.source }), now);
  // A column alone sorts high to low (strongest, newest); clicking it again flips that.
  const sort = filters.sort ? { column: filters.sort, dir: filters.dir ?? "desc" } : DEFAULT_LEAD_SORT;
  const leadFilters = { type: filters.type, includeBelowThreshold: !!filters.all, sort };
  const { shown, total } = filterLeads(leads, leadFilters);
  const empty = emptyReason(leads, leadFilters);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Leads"
        description="People publicly sharing a life moment. You review every message; nothing is sent automatically."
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
              {shown.length < total ? `${shown.length} of ${pluralize(total, "person", "people")}` : pluralize(total, "person", "people")}
            </p>
          )}
        </div>
        {empty ? <LeadEmptyState reason={empty} filters={filters} /> : <LeadList leads={shown} now={now} filters={filters} sort={sort} />}
      </section>
    </div>
  );
}
