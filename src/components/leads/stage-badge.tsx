// A lead's place in the review flow as a badge: New, Draft ready, Contacted, Do not contact.
// leadStage() works it out; the tone follows the Badge rules (amber waits on a reviewer).

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { leadStage, type Lead, type LeadStage } from "@/lib/leads";
import { stageLabel } from "@/lib/utils/labels";

const TONES: Record<LeadStage, BadgeTone> = {
  new: "gray",
  drafted: "amber",
  contacted: "green",
  do_not_contact: "red",
};

export function StageBadge({ lead }: { lead: Pick<Lead, "status" | "hasDraft" | "doNotContact"> }) {
  const stage = leadStage(lead);
  return <Badge tone={TONES[stage]}>{stageLabel(stage)}</Badge>;
}
