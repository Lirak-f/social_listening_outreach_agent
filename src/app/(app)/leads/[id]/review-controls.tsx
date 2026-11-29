"use client";

// The human-in-the-loop controls on the lead page (ARCHITECTURE.md section 8): edit the
// draft, copy and open the post, do not contact, reject. The app never posts. "Copy and
// open post" puts the text on the clipboard and opens the original post, and the reviewer
// replies there themselves. Copying is the approval (D43): there is no separate Approve
// button, so nothing on the page reads as if it might send a message.

import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Hint, Input, Textarea } from "@/components/ui/field";
import { ExternalLinkIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import type { DraftRow } from "@/lib/db/queries";
import { checkDraft, editedTextProblem } from "@/lib/draft-rules";
import { cn } from "@/lib/utils/cn";
import { copyDraft, reject, saveEdit, toggleDoNotContact, type ActionState } from "./actions";

/** Run one Server Action at a time and keep its error message. */
function useAction() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  function run(action: () => Promise<ActionState>) {
    setError(undefined);
    startTransition(async () => {
      const result = await action();
      setError(result.error);
    });
  }
  return { pending, error, setError, run };
}

export interface DraftView {
  id: string;
  status: DraftRow["status"];
  text: string; // the edited text if there is one, else the LLM's
  reviewer: string | null;
  reviewedAt: string | null; // already formatted
}

export function DraftEditor({ draft, postUrl, maxLength }: { draft: DraftView; postUrl: string; maxLength: number }) {
  const [text, setText] = useState(draft.text);
  const { pending, error, setError, run } = useAction();
  const editable = draft.status === "pending";
  const copied = draft.status === "actioned";
  const warnings = checkDraft(text, maxLength);

  function copyAndOpen() {
    // Check before the post opens: once it is open, the reviewer may paste right away.
    const problem = editable ? editedTextProblem(text) : undefined;
    if (problem) return setError(problem);
    // Open the post first, inside the click, so the browser does not block the new tab.
    window.open(postUrl, "_blank", "noopener,noreferrer");
    navigator.clipboard.writeText(text).then(
      () => run(() => copyDraft(draft.id, text)),
      () => setError("Could not copy. Select the text and copy it by hand."),
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {copied && (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="green">Copied{draft.reviewer ? ` by ${draft.reviewer}` : ""}</Badge>
          {draft.reviewedAt && <span className="text-xs text-ink-faint">{draft.reviewedAt}</span>}
        </div>
      )}

      {editable ? (
        <Textarea aria-label="Draft text" value={text} onChange={(e) => setText(e.target.value)} rows={7} />
      ) : (
        <p className="whitespace-pre-wrap wrap-break-word rounded-lg bg-subtle px-3 py-2.5 leading-relaxed text-ink">
          {draft.text}
        </p>
      )}

      <div className="flex items-center gap-2">
        {editable && text !== draft.text && (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => saveEdit(draft.id, text))}>
            Save edit
          </Button>
        )}
        <Hint className={cn("ml-auto tabular-nums", text.length > maxLength && "text-red-600")}>
          {text.length} / {maxLength} characters
        </Hint>
      </div>

      {editable && warnings.length > 0 && <Notice tone="warning">Check before copying: {warnings.join("; ")}.</Notice>}

      <Button variant="primary" className="w-full" disabled={pending} onClick={copyAndOpen}>
        <ExternalLinkIcon />
        {copied ? "Copy and open post again" : "Copy and open post"}
      </Button>
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}

/** Do not contact and Reject, side by side under the reply, as the other ways to settle a lead. */
export function PersonControls({ personId, doNotContact }: { personId: string; doNotContact: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const { pending, error, run } = useAction();

  // Reject asks for confirmation in place, with the optional reason, instead of a browser dialog.
  if (confirming) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50/40 p-3">
        <p className="text-sm font-medium text-ink">Reject this lead?</p>
        <Hint>This deletes the person and their posts now. They can come back if they post again.</Hint>
        <Input
          aria-label="Reason for rejecting (optional)"
          placeholder="Reason (optional, no personal details)"
          value={reason}
          maxLength={200}
          autoFocus
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="grid grid-cols-2 gap-2">
          <Button variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button variant="danger" disabled={pending} onClick={() => run(() => reject(personId, reason))}>
            Reject and delete
          </Button>
        </div>
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <Button disabled={pending} onClick={() => run(() => toggleDoNotContact(personId, !doNotContact))}>
          {doNotContact ? "Allow contact again" : "Do not contact"}
        </Button>
        <Button variant="danger" disabled={pending} onClick={() => setConfirming(true)}>
          Reject
        </Button>
      </div>
      <Hint>
        {doNotContact
          ? "Allow contact lets new posts from this account become leads again."
          : "Do not contact keeps this account out of future leads."}{" "}
        Reject deletes this person now.
      </Hint>
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}
