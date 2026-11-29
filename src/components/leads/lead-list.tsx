// The ranked list of people on the search page, as table-like rows. Each row links to the
// lead page and previews the post with the strongest signal.

import Link from "next/link";
import { signalLabel } from "@/config/signals";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { strongestSignal, type Lead } from "@/lib/leads";
import { cn } from "@/lib/utils/cn";
import { formatDate, formatRelativeDate } from "@/lib/utils/format";
import { platformLabel } from "@/lib/utils/labels";
import { HighlightedText } from "./highlighted-text";
import { LeadFlags } from "./lead-flags";
import { StrengthBadge } from "./strength-badge";

// Person | Life event | Strength | Last post. On a phone, the middle columns fold away.
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 md:grid-cols-[minmax(0,1fr)_200px_96px_96px]";

export function LeadList({ leads, now }: { leads: Lead[]; now: Date }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-card">
      <div className={cn(COLUMNS, "hidden border-b border-line bg-subtle px-4 py-2 text-xs font-medium text-ink-faint md:grid")}>
        <span>Person</span>
        <span>Life event</span>
        <span>Strength</span>
        <span className="text-right">Last post</span>
      </div>
      <ul className="divide-y divide-line">
        {leads.map((lead) => (
          <li key={lead.id}>
            <LeadRow lead={lead} now={now} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function LeadRow({ lead, now }: { lead: Lead; now: Date }) {
  const strongest = strongestSignal(lead);
  const name = lead.displayName ?? lead.handle;
  const [firstEvent, ...moreEvents] = lead.eventTypes;
  return (
    <Link
      href={`/leads/${lead.id}`}
      className={cn(COLUMNS, "items-start px-4 py-3 transition-colors hover:bg-subtle", !lead.isLead && "opacity-70")}
    >
      <div className="flex min-w-0 gap-3">
        <Avatar name={name} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate font-medium text-ink">{name}</span>
            <LeadFlags lead={lead} />
          </div>
          <p className="truncate text-xs text-ink-faint">
            @{lead.handle} · {platformLabel(lead.platform)}
          </p>
          {strongest && (
            <p className="mt-1.5 line-clamp-2 wrap-break-word text-[13px] text-ink-muted">
              <HighlightedText text={strongest.post.text} quotes={strongest.post.signals.map((s) => s.evidence)} />
            </p>
          )}
        </div>
      </div>

      <div className="hidden flex-wrap items-center gap-1 pt-0.5 md:flex">
        {firstEvent && <Badge>{signalLabel(firstEvent)}</Badge>}
        {moreEvents.length > 0 && <span className="text-xs text-ink-faint">+{moreEvents.length}</span>}
      </div>

      <div className="flex flex-col items-end gap-1 pt-0.5 md:items-start">
        <StrengthBadge score={lead.score} />
        <span className="text-xs text-ink-faint md:hidden">{formatRelativeDate(lead.lastSignalAt, now)}</span>
      </div>

      <time
        dateTime={lead.lastSignalAt.toISOString()}
        title={formatDate(lead.lastSignalAt)}
        className="hidden pt-1 text-right text-xs text-ink-faint md:block"
      >
        {formatRelativeDate(lead.lastSignalAt, now)}
      </time>
    </Link>
  );
}
