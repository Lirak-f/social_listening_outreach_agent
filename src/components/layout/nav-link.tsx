"use client";

// A navigation tab that looks selected on its own section. "Leads" also covers /leads/[id].

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

function isActive(href: string, pathname: string): boolean {
  if (href === "/") return pathname === "/" || pathname.startsWith("/leads");
  return pathname.startsWith(href);
}

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const active = isActive(href, usePathname());
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-md px-2.5 py-1.5 font-medium transition-colors",
        active ? "bg-subtle text-ink" : "text-ink-muted hover:bg-subtle hover:text-ink",
      )}
    >
      {children}
    </Link>
  );
}
