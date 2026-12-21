"use client";

import { useRouter } from "next/navigation";

import { getCity } from "@/lib/cities";
import { nightAreasByCity } from "@/lib/nightAreas";
import { socialShellHref, type SocialPostsShellState } from "@/lib/socialShell";

export default function SocialAreaField({ area }: { area: SocialPostsShellState["area"] }) {
  const router = useRouter();
  return (
    <label className="socialAreaField">
      <span>Nearby area</span>
      <select
        name="area"
        autoComplete="off"
        value={area ?? ""}
        onChange={(event) => {
          const area = event.currentTarget.value;
          router.push<string>(
            socialShellHref({
              tab: "posts",
              feed: "nearby",
              area: area ? (area as NonNullable<SocialPostsShellState["area"]>) : null,
            }),
          );
        }}
      >
        <option value="">Choose area</option>
        {nightAreasByCity().map((group) => (
          <optgroup key={group.cityId} label={getCity(group.cityId).displayName}>
            {group.areas.map((area) => (
              <option key={area.slug} value={area.slug}>
                {area.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
