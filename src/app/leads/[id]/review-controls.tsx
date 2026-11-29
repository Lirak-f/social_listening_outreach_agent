"use client";

// The human-in-the-loop controls on the lead page (ARCHITECTURE.md section 8):
// edit, approve, copy and open the post, back to editing, do not contact, reject.
// The app never posts. "Copy and open post" puts the text on the clipboard and opens the
// original post, and the reviewer replies there themselves.

import { useState, useTransition } from "react";
import { checkDraft } from "@/lib/draft-rules";
import {
  approve,
  backToEditing,
  recordCopy,
  reject,
  saveEdit,
  toggleDoNotContact,
  type ActionState,
} from "./actions";

const buttonClass = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700";
const primaryClass =
  "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";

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

function ErrorText({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
      {error}
    </p>
  );
}

export interface DraftView {
  id: string;
  status: "pending" | "approved" | "rejected" | "actioned";
  text: string; // the edited text if there is one, else the LLM's
  reviewer: string | null;
  reviewedAt: string | null; // already formatted
}

export function DraftEditor({ draft, postUrl, maxLength }: { draft: DraftView; postUrl: string; maxLength: number }) {
  const [text, setText] = useState(draft.text);
  const { pending, error, setError, run } = useAction();
  const editable = draft.status === "pending";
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
    <div className="mt-3 rounded-md border border-zinc-300 p-3 dark:border-zinc-700">
      {editable ? (
        <textarea
          aria-label="Draft text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={5}
          className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        />
      ) : (
        <p className="whitespace-pre-wrap break-words text-sm">{draft.text}</p>
      )}

      <p className="mt-1 text-xs text-zinc-500">
        {text.length} / {maxLength} characters
        {draft.reviewer && draft.reviewedAt && ` · approved by ${draft.reviewer}, ${draft.reviewedAt}`}
        {draft.status === "actioned" && " · copied and opened"}
      </p>
      {editable && warnings.length > 0 && (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Check before approving: {warnings.join("; ")}.</p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {editable && (
          <>
            <button type="button" className={primaryClass} disabled={pending} onClick={() => run(() => approve(draft.id, text))}>
              Approve
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={pending || text === draft.text}
              onClick={() => run(() => saveEdit(draft.id, text))}
            >
              Save edit
            </button>
          </>
        )}
        {(draft.status === "approved" || draft.status === "actioned") && (
          <button type="button" className={primaryClass} disabled={pending} onClick={copyAndOpen}>
            Copy and open post
          </button>
        )}
        {draft.status === "approved" && (
          <button type="button" className={buttonClass} disabled={pending} onClick={() => run(() => backToEditing(draft.id))}>
            Back to editing
          </button>
        )}
      </div>
      <ErrorText error={error} />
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
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass} disabled={pending} onClick={() => run(() => toggleDoNotContact(personId, !doNotContact))}>
          {doNotContact ? "Allow contact again" : "Do not contact"}
        </button>
        <input
          aria-label="Reason for rejecting (optional)"
          placeholder="Reason (optional, no personal details)"
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        />
        <button type="button" className={buttonClass} disabled={pending} onClick={onReject}>
          Reject
        </button>
      </div>
      <p className="mt-1 text-xs text-zinc-500">
        Reject deletes this person now. Do not contact also stops new posts from this account becoming leads.
      </p>
      <ErrorText error={error} />
    </div>
  );
}
