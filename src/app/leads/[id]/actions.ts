"use server";

// Server Actions on the lead detail page. Each one checks the session itself: the proxy is
// only the first gate, and actions can be called directly with a POST.
// None of them sends anything. Approving only unlocks "Copy and open post" (D6).

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toneConfig } from "@/config/tone";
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
  unapproveDraft,
} from "@/lib/db/queries";
import { namesCompany } from "@/lib/draft-rules";
import { buildLeads } from "@/lib/leads";
import { generateDraft } from "@/lib/pipeline/draft";
import { getSession } from "@/lib/session";

export type ActionState = { error?: string; saved?: boolean };

const Id = z.uuid();
const MAX_DRAFT_LENGTH = 2000; // a sanity cap; the platform limit is shown as a warning
const MAX_REASON_LENGTH = 200;

async function reviewer(): Promise<string | null> {
  return (await getSession())?.reviewer ?? null;
}

async function loadLead(personId: string) {
  const [lead] = buildLeads(await listLeadRows({ personId }), new Date());
  return lead;
}

/** "Write draft": ask the LLM for a first reply and store it as pending. */
export async function writeDraft(personId: string): Promise<ActionState> {
  const actor = await reviewer();
  if (!actor) return { error: "Your session ended. Log in again." };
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
    console.error("draft failed", error instanceof Error ? error.message : error);
    return { error: error instanceof Error ? error.message : "Could not write a draft." };
  }
  refresh(); // show the new draft
  return {};
}

/** Check an edited text. Returns an error message, or undefined if it is fine. */
function checkEditedText(text: string): string | undefined {
  if (!text.trim()) return "The draft is empty.";
  if (text.length > MAX_DRAFT_LENGTH) return `Keep the draft under ${MAX_DRAFT_LENGTH} characters.`;
  if (!namesCompany(text)) return `Keep the sign-off: the message must say you work at ${toneConfig.companyName}.`;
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
  const actor = await reviewer();
  if (!actor) return { error: "Your session ended. Log in again." };
  const problem = checkEditedText(text);
  if (problem) return { error: problem };
  const { error } = await loadDraftForAction(draftId);
  if (error) return { error };
  if (!(await saveDraftEdit(draftId, text, actor))) return { error: "Only a pending draft can be edited." };
  refresh();
  return { saved: true };
}

/** Approve the text as shown in the edit box (saving it first if it was changed). */
export async function approve(draftId: string, text: string): Promise<ActionState> {
  const actor = await reviewer();
  if (!actor) return { error: "Your session ended. Log in again." };
  const problem = checkEditedText(text);
  if (problem) return { error: problem };
  const { draft, error } = await loadDraftForAction(draftId);
  if (error || !draft) return { error };
  if (text !== (draft.editedText ?? draft.text) && !(await saveDraftEdit(draftId, text, actor))) {
    return { error: "Only a pending draft can be edited." };
  }
  if (!(await approveDraftRow(draftId, actor))) return { error: "Only a pending draft can be approved." };
  refresh();
  return {};
}

export async function backToEditing(draftId: string): Promise<ActionState> {
  const actor = await reviewer();
  if (!actor) return { error: "Your session ended. Log in again." };
  if (!Id.safeParse(draftId).success) return { error: "Unknown draft." };
  if (!(await unapproveDraft(draftId, actor))) return { error: "Only an approved draft can go back to editing." };
  refresh();
  return {};
}

/** Logged after the browser copied the text and opened the post. The reviewer posts it. */
export async function recordCopy(draftId: string): Promise<ActionState> {
  const actor = await reviewer();
  if (!actor) return { error: "Your session ended. Log in again." };
  const { error } = await loadDraftForAction(draftId);
  if (error) return { error };
  if (!(await markDraftCopied(draftId, actor))) return { error: "Approve the draft first." };
  refresh();
  return {};
}

export async function toggleDoNotContact(personId: string, on: boolean): Promise<ActionState> {
  const actor = await reviewer();
  if (!actor) return { error: "Your session ended. Log in again." };
  if (!Id.safeParse(personId).success) return { error: "Unknown person." };
  if (!(await setDoNotContact(personId, on, actor))) return { error: "This person is no longer stored." };
  refresh();
  return {};
}

/** Reject: dismiss the person, which deletes them and everything stored about them. */
export async function reject(personId: string, reason: string): Promise<ActionState> {
  const actor = await reviewer();
  if (!actor) return { error: "Your session ended. Log in again." };
  if (!Id.safeParse(personId).success) return { error: "Unknown person." };
  if (!(await dismissPerson(personId, reason.trim().slice(0, MAX_REASON_LENGTH), actor))) {
    return { error: "This person is no longer stored." };
  }
  redirect("/");
}
