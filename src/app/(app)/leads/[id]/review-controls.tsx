"use client";

// The human-in-the-loop controls on the lead page (ARCHITECTURE.md section 8):
// edit, approve, copy and open the post, back to editing, do not contact, reject.
// The app never posts. "Copy and open post" puts the text on the clipboard and opens the
// original post, and the reviewer replies there themselves.

import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Hint, Input, Textarea } from "@/components/ui/field";
import { ExternalLinkIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import type { DraftRow } from "@/lib/db/queries";
import { checkDraft } from "@/lib/draft-rules";
import { cn } from "@/lib/utils/cn";
import {
  approve,
  backToEditing,
  recordCopy,
  reject,
  saveEdit,
  toggleDoNotContact,
  type ActionState,
} from "./actions";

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
  const approved = draft.status === "approved" || draft.status === "actioned";
  const warnings = checkDraft(text, maxLength);

  function copyAndOpen() {
    // Open the post first, inside the click, so the browser does not block the new tab.
    window.open(postUrl, "_blank", "noopener,noreferrer");
    navigator.clipboard.writeText(draft.text).then(
      () => run(() => recordCopy(draft.id)),
      () => setError("Could not copy. Select the text and copy it by hand."),
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {editable && <Badge>Draft, not approved yet</Badge>}
        {approved && (
          <Badge tone="green">
            Approved{draft.reviewer ? ` by ${draft.reviewer}` : ""}
          </Badge>
        )}
        {draft.status === "actioned" && <Badge tone="green">Copied and opened</Badge>}
        {approved && draft.reviewedAt && <span className="text-xs text-ink-faint">{draft.reviewedAt}</span>}
      </div>

      {editable ? (
        <Textarea aria-label="Draft text" value={text} onChange={(e) => setText(e.target.value)} rows={7} />
      ) : (
        <p className="whitespace-pre-wrap wrap-break-word rounded-lg bg-subtle px-3 py-2.5 leading-relaxed text-ink">
          {draft.text}
        </p>
      )}

      <Hint className={cn("text-right tabular-nums", text.length > maxLength && "text-red-600")}>
        {text.length} / {maxLength} characters
      </Hint>

      {editable && warnings.length > 0 && <Notice tone="warning">Check before approving: {warnings.join("; ")}.</Notice>}

      <div className="flex flex-wrap gap-2">
        {editable && (
          <>
            <Button variant="primary" disabled={pending} onClick={() => run(() => approve(draft.id, text))}>
              Approve
            </Button>
            <Button disabled={pending || text === draft.text} onClick={() => run(() => saveEdit(draft.id, text))}>
              Save edit
            </Button>
          </>
        )}
        {approved && (
          <Button variant="primary" disabled={pending} onClick={copyAndOpen}>
            <ExternalLinkIcon />
            Copy and open post
          </Button>
        )}
        {draft.status === "approved" && (
          <Button variant="ghost" disabled={pending} onClick={() => run(() => backToEditing(draft.id))}>
            Back to editing
          </Button>
        )}
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}

export function PersonControls({ personId, doNotContact }: { personId: string; doNotContact: boolean }) {
  const [reason, setReason] = useState("");
  const { pending, error, run } = useAction();

  function onReject() {
    if (!window.confirm("Reject this lead? Everything stored about this person is deleted.")) return;
    run(() => reject(personId, reason));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Button className="self-start" disabled={pending} onClick={() => run(() => toggleDoNotContact(personId, !doNotContact))}>
          {doNotContact ? "Allow contact again" : "Do not contact"}
        </Button>
        <Hint>Stops new posts from this account becoming leads.</Hint>
      </div>

      <div className="flex flex-col gap-1.5 border-t border-line pt-4">
        <div className="flex gap-2">
          <Input
            aria-label="Reason for rejecting (optional)"
            placeholder="Reason (optional, no personal details)"
            value={reason}
            maxLength={200}
            onChange={(e) => setReason(e.target.value)}
            className="min-w-0 flex-1"
          />
          <Button variant="danger" disabled={pending} onClick={onReject}>
            Reject
          </Button>
        </div>
        <Hint>Reject deletes this person and their posts now.</Hint>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}
