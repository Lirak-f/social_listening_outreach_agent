// A short message in a tinted box: recorded data, a failed request, a sensitive lead.
// "danger" is announced to screen readers at once (role="alert"); the others politely.

import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

type NoticeTone = "info" | "warning" | "danger" | "sensitive";

const TONES: Record<NoticeTone, string> = {
  info: "border-blue-100 bg-blue-50 text-blue-900",
  warning: "border-amber-100 bg-amber-50 text-amber-900",
  danger: "border-red-100 bg-red-50 text-red-800",
  sensitive: "border-violet-100 bg-violet-50 text-violet-900",
};

export function Notice({
  tone = "info",
  title,
  className,
  children,
}: {
  tone?: NoticeTone;
  title?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("rounded-lg border px-3 py-2.5 text-[13px]", TONES[tone], className)}>
      {title && <p className="font-medium">{title}</p>}
      {children && <div className={title ? "mt-0.5 opacity-90" : undefined}>{children}</div>}
    </div>
  );
}
