"use client";

// Shown when a page throws, most often because the database could not be reached.
// In production Next.js hides the real message from the browser; `digest` matches the server log.

import Link from "next/link";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        The page could not load. This is often the database waking up or briefly unreachable, so trying again
        usually works.
      </p>
      <div className="mt-4 flex gap-3 text-sm">
        <button
          type="button"
          onClick={() => retry()}
          className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          Try again
        </button>
        <Link href="/" className="self-center underline">
          Back to leads
        </Link>
      </div>
      {digest && <p className="mt-4 text-xs text-zinc-500">Error id for the server logs: {digest}</p>}
    </main>
  );
}
