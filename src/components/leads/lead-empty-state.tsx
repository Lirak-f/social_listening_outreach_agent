// What the lead list says when it is empty, and what it offers to do next.
// The reason comes from emptyReason() in src/lib/leads.ts.

import { retentionConfig } from "@/config/retention";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import type { LeadSearchFilters, emptyReason } from "@/lib/leads";
import { pluralize } from "@/lib/utils/format";
import { platformLabel } from "@/lib/utils/labels";

type Reason = NonNullable<ReturnType<typeof emptyReason>>;

export function LeadEmptyState({ reason, filters }: { reason: Reason; filters: LeadSearchFilters }) {
  if (reason.kind === "nothing-stored") {
    return (
      <EmptyState title={`No people stored${filters.source ? ` from ${platformLabel(filters.source)}` : ""} yet`}>
        Search for keywords above, or wait for the daily collector run. Stored data is deleted after{" "}
        {retentionConfig.days} days.
      </EmptyState>
    );
  }

  if (reason.kind === "below-threshold") {
    const params = new URLSearchParams({
      ...(filters.type && { type: filters.type }),
      ...(filters.source && { source: filters.source }),
      all: "1",
    });
    return (
      <EmptyState
        title="No strong or medium leads"
        action={<ButtonLink href={`/?${params}`}>Show {pluralize(reason.count, "weak match", "weak matches")}</ButtonLink>}
      >
        {reason.count === 1 ? "One person matches" : `${reason.count} people match`}, but the signal is weak.
      </EmptyState>
    );
  }

  return (
    <EmptyState title="No people match these filters" action={<ButtonLink href="/">Clear filters</ButtonLink>} />
  );
}
