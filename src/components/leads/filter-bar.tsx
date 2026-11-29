// The filters above the lead list. A plain GET form, so it works without JavaScript and a
// filtered view is a URL you can bookmark (see LeadSearchParams in src/lib/leads.ts).

import { leadSignalTypes } from "@/config/signals";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/field";
import type { LeadSearchFilters } from "@/lib/leads";
import { platformLabel } from "@/lib/utils/labels";
import { SOURCE_PLATFORMS } from "@/lib/sources/types";

export function FilterBar({ filters }: { filters: LeadSearchFilters }) {
  return (
    <form method="get" className="flex flex-wrap items-center gap-2">
      {/* Keep the table's sort when the filters change. */}
      {filters.sort && <input type="hidden" name="sort" value={filters.sort} />}
      {filters.dir && <input type="hidden" name="dir" value={filters.dir} />}
      <Select name="type" defaultValue={filters.type ?? ""} aria-label="Life event">
        <option value="">All life events</option>
        {leadSignalTypes().map((type) => (
          <option key={type.id} value={type.id}>
            {type.label}
          </option>
        ))}
      </Select>
      <Select name="source" defaultValue={filters.source ?? ""} aria-label="Source">
        <option value="">All sources</option>
        {SOURCE_PLATFORMS.map((platform) => (
          <option key={platform} value={platform}>
            {platformLabel(platform)}
          </option>
        ))}
      </Select>
      <label className="flex h-9 items-center gap-2 rounded-lg px-2 text-ink-muted">
        <Checkbox name="all" value="1" defaultChecked={!!filters.all} />
        Include weak matches
      </label>
      <Button type="submit" size="md">
        Apply
      </Button>
    </form>
  );
}
