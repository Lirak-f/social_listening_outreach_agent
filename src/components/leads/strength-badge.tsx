// A lead's score as a word with signal bars ("Strong", "Medium", "Weak"), instead of a number.
// The thresholds are in src/config/scoring.ts; leadStrength() applies them.

import { Badge, type BadgeTone } from "@/components/ui/badge";
import { leadStrength, type LeadStrength } from "@/lib/leads";
import { cn } from "@/lib/utils/cn";

const STYLES: Record<LeadStrength, { label: string; tone: BadgeTone; bars: number }> = {
  strong: { label: "Strong", tone: "green", bars: 3 },
  medium: { label: "Medium", tone: "blue", bars: 2 },
  weak: { label: "Weak", tone: "gray", bars: 1 },
};

export function StrengthBadge({ score }: { score: number }) {
  const style = STYLES[leadStrength(score)];
  return (
    <Badge tone={style.tone}>
      <span aria-hidden className="flex h-2.5 items-end gap-px">
        {[1, 2, 3].map((bar) => (
          <span
            key={bar}
            className={cn("w-[3px] rounded-[1px] bg-current", bar > style.bars && "opacity-25")}
            style={{ height: `${bar * 33}%` }}
          />
        ))}
      </span>
      {style.label}
    </Badge>
  );
}
