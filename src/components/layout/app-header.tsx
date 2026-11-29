// The bar on top of every logged-in page: app mark, navigation, the reviewer and log out.

import Link from "next/link";
import { logout } from "@/app/(auth)/login/actions";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { LogoMark } from "@/components/ui/icons";
import { getSession } from "@/lib/session";
import { NavLink } from "./nav-link";

export async function AppHeader() {
  const session = await getSession();
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface/90 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-4 px-4 sm:gap-6 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight text-ink">
          <LogoMark />
          <span className="hidden sm:inline">Social Listening</span>
        </Link>
        <nav className="flex items-center gap-1">
          <NavLink href="/">Leads</NavLink>
          <NavLink href="/audit">Audit log</NavLink>
        </nav>
        {session && (
          <form action={logout} className="ml-auto flex items-center gap-2">
            <Avatar name={session.reviewer} size="sm" />
            <span className="hidden max-w-40 truncate text-ink-muted sm:inline">{session.reviewer}</span>
            <Button type="submit" variant="ghost" size="sm">
              Log out
            </Button>
          </form>
        )}
      </div>
    </header>
  );
}
