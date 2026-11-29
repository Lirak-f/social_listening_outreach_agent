"use client";

// Shown when a page throws, most often because the database could not be reached.
// In production Next.js hides the real message from the browser; `digest` matches the server log.

import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <EmptyState
      title="Something went wrong"
      action={
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => retry()}>
            Try again
          </Button>
          <ButtonLink href="/">Back to leads</ButtonLink>
        </div>
      }
    >
      <p>
        The page could not load. This is often the database waking up or briefly unreachable, so trying again usually
        works.
      </p>
      {digest && <p className="mt-2 text-xs text-ink-faint">Error id for the server logs: {digest}</p>}
    </EmptyState>
  );
}
