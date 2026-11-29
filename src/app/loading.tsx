// Shown while a page's data loads (Next.js wraps every page below this folder in Suspense with it).
// The database can take a few seconds to wake up after a quiet spell (Neon scales to zero).

export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12" aria-busy="true">
      <p role="status" className="text-sm text-zinc-600 dark:text-zinc-400">
        Loading…
      </p>
      <div className="mt-6 flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-20 animate-pulse rounded-md bg-zinc-100 dark:bg-zinc-900" />
        ))}
      </div>
    </main>
  );
}
