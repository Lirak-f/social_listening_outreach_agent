// Lead detail: everything we stored about one person, and why they scored what they did.
// Each post shows its highlighted evidence, a link to the original, and every signal's breakdown.

import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { scoringConfig } from "@/config/scoring";
import { toneConfig } from "@/config/tone";
import { listDrafts, listLeadRows, type DraftRow } from "@/lib/db/queries";
import { buildLeads, type Lead } from "@/lib/leads";
import { AppHeader } from "../../app-header";
import { Badge, BreakdownFormula, Highlighted, formatDate } from "../../lead-ui";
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
    <main className="mx-auto w-full max-w-3xl px-4 py-12">
      <AppHeader />
      <p className="mt-4 text-sm">
        <Link href="/" className="underline">
          ← Back to leads
        </Link>
      </p>

      <section className="mt-4">
        <h1 className="text-xl font-semibold">{lead.displayName ?? lead.handle}</h1>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
          <span>@{lead.handle}</span>
          <span>{lead.platform}</span>
          {lead.profileUrl && (
            <a href={lead.profileUrl} target="_blank" rel="noopener noreferrer" className="underline">
              Profile
            </a>
          )}
          <Badge kind="neutral">{lead.status}</Badge>
          {lead.fromFixture && <Badge kind="recorded">recorded data</Badge>}
          {lead.sensitive && <Badge kind="sensitive">sensitive</Badge>}
          {lead.doNotContact && <Badge kind="dnc">do not contact</Badge>}
        </div>
        {lead.fromFixture && (
          <p role="status" className="mt-3 rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-100">
            Some posts are recorded data, not live. Their author names are pseudonyms, so their links do not
            open real posts.
          </p>
        )}
        {lead.sensitive && (
          <p className="mt-3 rounded-md bg-violet-50 px-3 py-2 text-sm text-violet-900 dark:bg-violet-950 dark:text-violet-100">
            Sensitive: any message should offer support only, with no product mention.
          </p>
        )}
      </section>

      <section className="mt-6">
        <h2 className="text-lg font-semibold">
          Score <span className="font-mono">{lead.score.toFixed(2)}</span>
          {!lead.isLead && (
            <span className="ml-2 text-sm font-normal text-zinc-500">
              below the lead threshold ({scoringConfig.leadThreshold})
            </span>
          )}
        </h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Each signal below adds to the score: score = 1 − (1 − s₁) × (1 − s₂) × …, so several signals add up
          but the score never passes 1. Signals older than {scoringConfig.windowDays} days do not count.
        </p>
      </section>

      <section className="mt-6">
        <h2 className="text-lg font-semibold">Posts</h2>
        <ul className="mt-3 flex flex-col gap-4">
          {lead.posts.map((post) => (
            <li key={post.id} className="rounded-md border border-zinc-300 p-3 dark:border-zinc-700">
              <p className="whitespace-pre-wrap break-words text-sm">
                <Highlighted text={post.text} quotes={post.signals.map((s) => s.evidence)} />
              </p>
              <div className="mt-2 flex flex-wrap gap-x-3 text-xs text-zinc-500">
                <span>{formatDate(post.postedAt)}</span>
                <a href={post.url} target="_blank" rel="noopener noreferrer" className="underline">
                  Open original post
                </a>
                {post.fromFixture && <Badge kind="recorded">recorded data</Badge>}
              </div>
              <ul className="mt-3 flex flex-col gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                {post.signals.map((s) => (
                  <li key={s.id}>
                    <p>
                      <strong>{s.label}</strong>, tier {s.tier}, {s.timing}, adds{" "}
                      <span className="font-mono">{s.breakdown.score.toFixed(2)}</span>
                      {s.sensitive && (
                        <>
                          {" "}
                          <Badge kind="sensitive">sensitive</Badge>
                        </>
                      )}
                    </p>
                    <p className="text-zinc-500">&ldquo;{s.evidence}&rdquo;</p>
                    <p className="text-zinc-500">
                      <BreakdownFormula breakdown={s.breakdown} subject={s.subject} />
                    </p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <DraftSection lead={lead} draft={drafts[0]} />
    </main>
  );
}

function DraftSection({ lead, draft }: { lead: Lead; draft: DraftRow | undefined }) {
  // The post the draft replies to. If its signal is gone, fall back to the newest post.
  const target = lead.posts.find((p) => p.signals.some((s) => s.id === draft?.signalId)) ?? lead.posts[0];
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">Draft</h2>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        A suggested first reply to the post with the strongest signal. Nothing is sent: approve it, then
        &ldquo;Copy and open post&rdquo; copies the text and opens the post, and you reply there yourself.
      </p>
      {lead.sensitive && (
        <p className="mt-2">
          <Badge kind="sensitive">sensitive: support only, no product mention</Badge>
        </p>
      )}
      {lead.doNotContact ? (
        <p className="mt-3 text-sm">This person is marked do not contact, so drafts are hidden.</p>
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
        <WriteDraftButton personId={lead.id} />
      )}

      <h2 className="mt-8 text-lg font-semibold">This person</h2>
      <PersonControls personId={lead.id} doNotContact={lead.doNotContact} />
    </section>
  );
}
