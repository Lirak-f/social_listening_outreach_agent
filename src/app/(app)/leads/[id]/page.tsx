// Lead detail: everything we stored about one person, and a suggested first reply.
// Each post shows the words that carry the signal, highlighted, and a link to the original.

import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { scoringConfig } from "@/config/scoring";
import { toneConfig } from "@/config/tone";
import { HighlightedText } from "@/components/leads/highlighted-text";
import { LeadFlags } from "@/components/leads/lead-flags";
import { StrengthBadge } from "@/components/leads/strength-badge";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ArrowLeftIcon, ExternalLinkIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { listDrafts, listLeadRows, type DraftRow } from "@/lib/db/queries";
import { buildLeads, type Lead, type LeadPost } from "@/lib/leads";
import { formatDate } from "@/lib/utils/format";
import { platformLabel, timingLabel } from "@/lib/utils/labels";
import { DraftEditor, PersonControls } from "./review-controls";
import { WriteDraftButton } from "./write-draft-button";

export default async function LeadPage({ params }: PageProps<"/leads/[id]">) {
  const { id } = await params;
  // Not a uuid: no such person (and Postgres would reject the query).
  if (!z.uuid().safeParse(id).success) notFound();

  const [rows, drafts] = await Promise.all([listLeadRows({ personId: id }), listDrafts(id)]);
  const [lead] = buildLeads(rows, new Date());
  if (!lead) notFound();

  return (
    <div className="flex flex-col gap-6">
      <Link href="/" className="inline-flex w-fit items-center gap-1.5 text-ink-muted hover:text-ink">
        <ArrowLeftIcon />
        Leads
      </Link>

      <LeadHeader lead={lead} />

      {(lead.fromFixture || lead.sensitive) && (
        <div className="flex flex-col gap-2">
          {lead.sensitive && (
            <Notice tone="sensitive" title="Sensitive moment">
              Any message should offer support only, with no product mention.
            </Notice>
          )}
          {lead.fromFixture && (
            <Notice tone="info" title="Recorded data">
              Some posts are recorded, not live. Their author names are pseudonyms, so their links do not open real
              posts.
            </Notice>
          )}
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card>
          <CardHeader
            title={`Posts (${lead.posts.length})`}
            description="Highlighted words are what the AI read as the life moment."
          />
          <ul className="divide-y divide-line">
            {lead.posts.map((post) => (
              <PostItem key={post.id} post={post} />
            ))}
          </ul>
          <details className="border-t border-line px-4 py-3 text-[13px] text-ink-muted">
            <summary className="cursor-pointer select-none text-ink-faint hover:text-ink">How strength is worked out</summary>
            <p className="mt-2">
              Each life moment counts for more when the person says it plainly, when it matters more for protecting a
              family, when the AI is confident, and when the post is recent: it counts half as much after{" "}
              {scoringConfig.halfLifeDays} days. Several posts from one person add up. Posts older than{" "}
              {scoringConfig.windowDays} days do not count.
            </p>
          </details>
        </Card>

        <div className="flex flex-col gap-6 lg:sticky lg:top-20">
          <DraftCard lead={lead} draft={drafts[0]} />
          <Card>
            <CardHeader title="Manage lead" />
            <CardBody>
              <PersonControls personId={lead.id} doNotContact={lead.doNotContact} />
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}

function LeadHeader({ lead }: { lead: Lead }) {
  const name = lead.displayName ?? lead.handle;
  return (
    <header className="flex flex-wrap items-center gap-4">
      <Avatar name={name} size="lg" />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-xl font-semibold tracking-tight text-ink">{name}</h1>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-ink-muted">
          <span>@{lead.handle}</span>
          <span aria-hidden>·</span>
          <span>{platformLabel(lead.platform)}</span>
          {lead.profileUrl && (
            <>
              <span aria-hidden>·</span>
              <a
                href={lead.profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline"
              >
                Profile
                <ExternalLinkIcon className="size-3.5" />
              </a>
            </>
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <StrengthBadge score={lead.score} />
        <LeadFlags lead={lead} />
      </div>
    </header>
  );
}

function PostItem({ post }: { post: LeadPost }) {
  return (
    <li className="px-4 py-4">
      <p className="whitespace-pre-wrap wrap-break-word leading-relaxed text-ink">
        <HighlightedText text={post.text} quotes={post.signals.map((s) => s.evidence)} />
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {post.signals.map((signal) => (
          <span key={signal.id} className="inline-flex items-center gap-1.5">
            <Badge tone={signal.sensitive ? "violet" : "gray"}>{signal.label}</Badge>
            <span className="text-xs text-ink-faint">
              {scoringConfig.tierLabel[signal.tier]} · {timingLabel(signal.timing)}
            </span>
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
        <time dateTime={post.postedAt.toISOString()}>{formatDate(post.postedAt)}</time>
        <a
          href={post.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-accent hover:underline"
        >
          Open post
          <ExternalLinkIcon className="size-3.5" />
        </a>
        {post.fromFixture && <Badge tone="blue">Recorded data</Badge>}
      </div>
    </li>
  );
}

function DraftCard({ lead, draft }: { lead: Lead; draft: DraftRow | undefined }) {
  // The post the draft replies to. If its signal is gone, fall back to the newest post.
  const target = lead.posts.find((p) => p.signals.some((s) => s.id === draft?.signalId)) ?? lead.posts[0];
  return (
    <Card>
      <CardHeader
        title="Suggested reply"
        description="A first reply to their strongest post. Nothing is sent: you approve it, copy it and post it yourself."
      />
      <CardBody>
        {lead.doNotContact ? (
          <p className="text-ink-muted">This person is marked do not contact, so drafts are hidden.</p>
        ) : draft ? (
          <DraftEditor
            // Remount when the stored text changes, so the edit box starts from it.
            key={`${draft.id}:${draft.editedText ?? draft.text}`}
            draft={{
              id: draft.id,
              status: draft.status,
              text: draft.editedText ?? draft.text,
              reviewer: draft.reviewer,
              reviewedAt: draft.reviewedAt ? formatDate(draft.reviewedAt) : null,
            }}
            postUrl={target.url}
            maxLength={toneConfig.maxLength[lead.platform]}
          />
        ) : (
          <WriteDraftButton personId={lead.id} sensitive={lead.sensitive} />
        )}
      </CardBody>
    </Card>
  );
}
