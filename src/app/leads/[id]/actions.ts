"use server";

// Server Actions on the lead detail page. Each one checks the session itself: the proxy is
// only the first gate, and actions can be called directly with a POST.

import { refresh } from "next/cache";
import { z } from "zod";
import { insertDraft, listDrafts, listLeadRows } from "@/lib/db/queries";
import { buildLeads } from "@/lib/leads";
import { generateDraft } from "@/lib/pipeline/draft";
import { getSession } from "@/lib/session";

export type ActionState = { error?: string };

/** "Write draft": ask the LLM for a first reply and store it as pending. Sends nothing. */
export async function writeDraft(personId: string): Promise<ActionState> {
  const session = await getSession();
  if (!session) return { error: "Your session ended. Log in again." };
  if (!z.uuid().safeParse(personId).success) return { error: "Unknown person." };

  const [lead] = buildLeads(await listLeadRows({ personId }), new Date());
  if (!lead) return { error: "This person is no longer stored." };
  if (lead.doNotContact) return { error: "This person is marked do not contact." };
  // One draft per lead for now ("Regenerate" is planned). Also stops a double click
  // from spending two LLM calls.
  if ((await listDrafts(personId)).length > 0) return { error: "This person already has a draft." };

  try {
    const draft = await generateDraft(lead, session.reviewer);
    await insertDraft({ personId, signalId: draft.signalId, channel: draft.channel, text: draft.text }, session.reviewer);
  } catch (error) {
    console.error("draft failed", error instanceof Error ? error.message : error);
    return { error: error instanceof Error ? error.message : "Could not write a draft." };
  }
  refresh(); // show the new draft
  return {};
}
