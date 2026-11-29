import { logout } from "./(auth)/login/actions";
import { sourcesConfig } from "@/config/sources";
import { getSession } from "@/lib/session";
import { isSourceAvailable } from "@/lib/sources";
import { PLATFORMS } from "@/lib/sources/types";
import { FetchFresh } from "./fetch-fresh";

export default async function Home() {
  const session = await getSession();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-12">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Social Listening Outreach</h1>
        {session && (
          <form action={logout} className="text-sm text-zinc-600 dark:text-zinc-400">
            {session.reviewer} ·{" "}
            <button type="submit" className="underline">
              Log out
            </button>
          </form>
        )}
      </header>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        Find public posts about life moments. A person reviews every message. Nothing is sent
        automatically.
      </p>
      <FetchFresh
        // "manual" is the import form (Phase 3), not something to search.
        sources={PLATFORMS.filter((p) => p !== "manual" && isSourceAvailable(p))}
        defaultSources={sourcesConfig.defaultSources}
      />
    </main>
  );
}
