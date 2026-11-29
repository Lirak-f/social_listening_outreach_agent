// The header on every logged-in page: app name, navigation, reviewer name and log out.

import Link from "next/link";
import { logout } from "./(auth)/login/actions";
import { getSession } from "@/lib/session";

export async function AppHeader() {
  const session = await getSession();
  return (
    <header className="flex flex-wrap items-baseline justify-between gap-2">
      <div className="flex flex-wrap items-baseline gap-x-4">
        <Link href="/" className="text-2xl font-semibold">
          Social Listening Outreach
        </Link>
        <nav className="flex gap-3 text-sm text-zinc-600 dark:text-zinc-400">
          <Link href="/" className="underline">
            Leads
          </Link>
          <Link href="/audit" className="underline">
            Audit log
          </Link>
        </nav>
      </div>
      {session && (
        <form action={logout} className="text-sm text-zinc-600 dark:text-zinc-400">
          {session.reviewer} ·{" "}
          <button type="submit" className="underline">
            Log out
          </button>
        </form>
      )}
    </header>
  );
}
