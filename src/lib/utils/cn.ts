// Join class names, skipping empty ones: cn("px-2", isActive && "bg-subtle").

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}
