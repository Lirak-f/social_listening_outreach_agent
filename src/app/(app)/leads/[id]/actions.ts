"use server";

// Server Actions on the lead detail page. Each one checks the session itself: the proxy is
// only the first gate, and actions can be called directly with a POST.
// None of them sends anything. "Copy and open post" approves the text, and the reviewer
// posts it themselves (D6, D43).

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  approveDraft as approveDraftRow,
  dismissPerson,
  getDraft,
  insertDraft,
  listDrafts,
  listLeadRows,
  markDraftCopied,
  saveDraftEdit,
  setDoNotContact,
} from "@/lib/db/queries";
import { editedTextProblem } from "@/lib/draft-rules";
import { buildLeads } from "@/lib/leads";
import { generateDraft } from "@/lib/pipeline/draft";
import { getSession } from "@/lib/session";
import { errorMessage } from "@/lib/utils/errors";

export type ActionState = { error?: string; saved?: boolean };

const Id = z.uuid();
const MAX_REASON_LENGTH = 200;

/** Run `action` as the logged-in reviewer, whose name goes in the audit log. */
async function asReviewer(action: (actor: string) => Promise<ActionState>): Promise<ActionState> {
  const actor = (await getSession())?.reviewer;
  if (!actor) return { error: "Your session ended. Log in again." };
  return action(actor);
}

async function loadLead(personId: string) {
  const [lead] = buildLeads(await listLeadRows({ personId }), new Date());
  return lead;
}

/** "Write draft": ask the LLM for a first reply and store it as pending. */
export async function writeDraft(personId: string): Promise<ActionState> {
  return asReviewer(async (actor) => {
    if (!Id.safeParse(personId).success) return { error: "Unknown person." };
    const lead = await loadLead(personId);
    if (!lead) return { error: "This person is no longer stored." };
    if (lead.doNotContact) return { error: "This person is marked do not contact." };
    // One draft per lead for now ("Regenerate" is planned). Also stops a double click
    // from spending two LLM calls.
    if ((await listDrafts(personId)).length > 0) return { error: "This person already has a draft." };

    try {
      const draft = await generateDraft(lead, actor);
      await insertDraft({ personId, signalId: draft.signalId, channel: draft.channel, text: draft.text }, actor);
    } catch (error) {
      console.error("draft failed", errorMessage(error));
      return { error: errorMessage(error, "Could not write a draft.") };
    }
    refresh(); // show the new draft
    return {};
  });
}

/** Load a pending or approved draft that is not for a do-not-contact person. */
async function loadDraftForAction(draftId: string) {
  if (!Id.safeParse(draftId).success) return { error: "Unknown draft." };
  const draft = await getDraft(draftId);
  if (!draft) return { error: "This draft no longer exists." };
  const lead = await loadLead(draft.personId);
  if (!lead) return { error: "This person is no longer stored." };
  if (lead.doNotContact) return { error: "This person is marked do not contact." };
  return { draft };
}

export async function saveEdit(draftId: string, text: string): Promise<ActionState> {
  return asReviewer(async (actor) => {
    const problem = editedTextProblem(text);
    if (problem) return { error: problem };
    const { error } = await loadDraftForAction(draftId);
    if (error) return { error };
    if (!(await saveDraftEdit(draftId, text, actor))) return { error: "Only a pending draft can be edited." };
    refresh();
    return { saved: true };
  });
}

/**
 * "Copy and open post". The browser has already copied the text and opened the post; this
 * records it. Copying is the approval: a pending draft is saved with the reviewer's text,
 * approved and marked copied, in that order, so the audit log shows each step. A draft that
 * was already copied keeps its text and is just logged again.
 */
export async function copyDraft(draftId: string, text: string): Promise<ActionState> {
  return asReviewer(async (actor) => {
    const { draft, error } = await loadDraftForAction(draftId);
    if (error || !draft) return { error };
    if (draft.status === "pending") {
      const problem = editedTextProblem(text);
      if (problem) return { error: problem };
      if (text !== (draft.editedText ?? draft.text) && !(await saveDraftEdit(draftId, text, actor))) {
        return { error: "Only a pending draft can be edited." };
      }
      if (!(await approveDraftRow(draftId, actor))) return { error: "Only a pending draft can be approved." };
    }
    if (!(await markDraftCopied(draftId, actor))) return { error: "This draft can no longer be copied." };
    refresh();
    return {};
  });
}

export async function toggleDoNotContact(personId: string, on: boolean): Promise<ActionState> {
  return asReviewer(async (actor) => {
    if (!Id.safeParse(personId).success) return { error: "Unknown person." };
    if (!(await setDoNotContact(personId, on, actor))) return { error: "This person is no longer stored." };
    refresh();
    return {};
  });
}

/** Reject: dismiss the person, which deletes them and everything stored about them. */
export async function reject(personId: string, reason: string): Promise<ActionState> {
  return asReviewer(async (actor) => {
    if (!Id.safeParse(personId).success) return { error: "Unknown person." };
    if (!(await dismissPerson(personId, reason.trim().slice(0, MAX_REASON_LENGTH), actor))) {
      return { error: "This person is no longer stored." };
    }
    redirect("/"); // throws, so nothing after it runs
  });
}
