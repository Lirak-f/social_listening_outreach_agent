// The few icons the app needs, as inline SVG (no icon library). 16px, drawn with currentColor,
// so they take the text color around them. Decorative: screen readers skip them.

import type { ReactNode } from "react";

function Icon({ children, className = "size-4" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {children}
    </svg>
  );
}

export function ArrowLeftIcon(props: { className?: string }) {
  return (
    <Icon {...props}>
      <path d="M13 8H3M7 4 3 8l4 4" />
    </Icon>
  );
}

export function ChevronDownIcon(props: { className?: string }) {
  return (
    <Icon {...props}>
      <path d="m4 6 4 4 4-4" />
    </Icon>
  );
}

export function ExternalLinkIcon(props: { className?: string }) {
  return (
    <Icon {...props}>
      <path d="M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5" />
    </Icon>
  );
}

export function SearchIcon(props: { className?: string }) {
  return (
    <Icon {...props}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3 3" />
    </Icon>
  );
}

export function SparkleIcon(props: { className?: string }) {
  return (
    <Icon {...props}>
      <path d="M8 2.5 9.2 6.8 13.5 8 9.2 9.2 8 13.5 6.8 9.2 2.5 8l4.3-1.2L8 2.5Z" />
    </Icon>
  );
}

/** The app's mark: a few rings, like a signal being picked up. */
export function LogoMark() {
  return (
    <span className="inline-flex size-7 items-center justify-center rounded-lg bg-accent text-white shadow-card">
      <Icon className="size-4">
        <circle cx="8" cy="8" r="1.25" fill="currentColor" />
        <path d="M5.2 10.8a4 4 0 0 1 0-5.6M10.8 5.2a4 4 0 0 1 0 5.6M3.1 12.9a7 7 0 0 1 0-9.8M12.9 3.1a7 7 0 0 1 0 9.8" />
      </Icon>
    </span>
  );
}
