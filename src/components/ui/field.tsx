// Form controls with one shared look: text input, text area, select, checkbox, plus a label
// and a hint line. They pass every prop through, so they work in plain HTML forms too.

import type { ComponentProps } from "react";
import { cn } from "@/lib/utils/cn";
import { ChevronDownIcon } from "./icons";

// No width here: text fields fill their row (w-full), a select is as wide as its options.
const CONTROL =
  "rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink shadow-card " +
  "placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15 " +
  "disabled:opacity-60";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(CONTROL, "h-9 w-full", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(CONTROL, "w-full py-2 leading-relaxed", className)} {...props} />;
}

// The browser's own arrow ignores padding and sits against the border, so it is hidden
// (appearance-none) and a chevron is drawn on top, inset from the right edge.
export function Select({ className, ...props }: ComponentProps<"select">) {
  return (
    <span className="relative inline-flex">
      <select className={cn(CONTROL, "h-9 appearance-none pr-9", className)} {...props} />
      <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-faint" />
    </span>
  );
}

export function Checkbox({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  return <input type="checkbox" className={cn("size-4 rounded accent-accent", className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("text-sm font-medium text-ink", className)} {...props} />;
}

export function Hint({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("text-xs text-ink-faint", className)} {...props} />;
}
