// The badges a reviewer must notice on a lead besides its status: recorded (not live) data
// and a sensitive moment. Nothing is shown for a plain lead. The status has its own badge
// (StageBadge), which also covers do not contact.

import { Badge } from "@/components/ui/badge";
import type { Lead } from "@/lib/leads";

export function LeadFlags({ lead }: { lead: Pick<Lead, "fromFixture" | "sensitive"> }) {
  return (
    <>
      {lead.sensitive && <Badge tone="violet">Sensitive</Badge>}
      {lead.fromFixture && <Badge tone="blue">Recorded data</Badge>}
    </>
  );
}
