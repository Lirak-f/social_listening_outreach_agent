"use client";

// The "Write draft" button. A form, so it shows a pending state while the LLM writes.

import { useActionState } from "react";
import { writeDraft, type ActionState } from "./actions";

export function WriteDraftButton({ personId }: { personId: string }) {
  const [state, formAction, pending] = useActionState<ActionState>(() => writeDraft(personId), {});
  return (
    <form action={formAction} className="mt-3">
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
      >
        {pending ? "Writing…" : "Write draft"}
      </button>
      {state.error && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {state.error}
        </p>
      )}
    </form>
  );
}
