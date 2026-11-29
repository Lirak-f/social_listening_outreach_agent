// Shown when a lead page's person does not exist (notFound() in page.tsx).

import { retentionConfig } from "@/config/retention";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function LeadNotFound() {
  return (
    <EmptyState
      title="This person is not stored"
      action={
        <div className="flex gap-2">
          <ButtonLink href="/">Back to leads</ButtonLink>
          <ButtonLink href="/audit" variant="ghost">
            Audit log
          </ButtonLink>
        </div>
      }
    >
      They were rejected, or their data was deleted {retentionConfig.days} days after it was stored. The audit log
      still lists what was done.
    </EmptyState>
  );
}
