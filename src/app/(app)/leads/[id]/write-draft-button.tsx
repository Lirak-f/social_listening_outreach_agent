"use client";

// The "Write draft" button. A form, so it shows a pending state while the LLM writes.

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/field";
import { SparkleIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { writeDraft, type ActionState } from "./actions";

export function WriteDraftButton({ personId, sensitive }: { personId: string; sensitive: boolean }) {
  const [state, formAction, pending] = useActionState<ActionState>(() => writeDraft(personId), {});
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Hint>
        {sensitive
          ? "The AI writes a short, gentle note of support, with no product mention."
          : "The AI writes a short, human reply to what they said. It never pitches insurance."}
      </Hint>
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        <SparkleIcon />
        {pending ? "Writing…" : "Write draft"}
      </Button>
      {state.error && <Notice tone="danger">{state.error}</Notice>}
    </form>
  );
}
