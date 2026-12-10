import type { CityId } from "@/lib/cities";
import type { NightArea } from "@/lib/nightAreas";
import type { NightAreaSelectorGroup } from "@/lib/nightAreaPicker";

export default function PlanGenerationAreaPicker({
  area,
  filterCityId,
  groups,
  split,
  now,
  error,
  labelOption,
  groupAreas,
  onChange,
}: {
  area: NightArea | null;
  filterCityId: CityId | null;
  groups: readonly NightAreaSelectorGroup[];
  split: boolean;
  now: Date;
  error: string | null;
  labelOption: (area: NightArea, includeCity: boolean, split: boolean, now: Date) => string;
  groupAreas: (groups: readonly NightAreaSelectorGroup[]) => Array<{ label: string; areas: NightArea[] }>;
  onChange: (slug: string) => void;
}) {
  const cityGroups = groupAreas(groups.map((group) => ({
    ...group,
    areas: filterCityId ? group.areas.filter((candidate) => candidate.cityId === filterCityId) : group.areas,
  })));
  return (
    <>
      <label htmlFor="plan-context-area" data-area-name={area ? labelOption(area, false, split, now) : "Choose an area"}>
        Area
        <select id="plan-context-area" aria-label="Area" aria-describedby={[split ? "plan-context-note" : null, error ? "plan-context-area-error" : null, "plan-route-status"].filter(Boolean).join(" ")} value={area?.slug ?? ""} onChange={(event) => onChange(event.target.value)}>
          <option value="" disabled>Choose an area</option>
          {cityGroups.map((group) => <optgroup key={group.label} label={group.label}>
            {group.areas.map((candidate) => <option key={candidate.slug} value={candidate.slug}>{labelOption(candidate, false, split, now)}</option>)}
          </optgroup>)}
        </select>
      </label>
      {error ? <p id="plan-context-area-error" className="planComposer__error" role="alert">{error}</p> : null}
    </>
  );
}
