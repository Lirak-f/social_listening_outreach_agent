// The badges a reviewer must notice on a lead: its review status, recorded (not live) data,
// a sensitive moment, do not contact. Nothing is shown for a plain new lead.

import { Badge } from "@/components/ui/badge";
import type { Lead } from "@/lib/leads";
import { statusLabel } from "@/lib/utils/labels";

export function LeadFlags({ lead }: { lead: Pick<Lead, "status" | "fromFixture" | "sensitive" | "doNotContact"> }) {
  return (
    <>
      {lead.status !== "new" && <Badge tone="green">{statusLabel(lead.status)}</Badge>}
      {lead.sensitive && <Badge tone="violet">Sensitive</Badge>}
      {lead.doNotContact && <Badge tone="red">Do not contact</Badge>}
      {lead.fromFixture && <Badge tone="blue">Recorded data</Badge>}
    </>
  );
}
