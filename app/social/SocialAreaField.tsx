"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { getCity } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { nearMeLocationFailure, nearMeLocationMessage, requestNearMePosition } from "@/lib/nearMeLocation";
import { nightAreasByCity, type NightAreaSlug } from "@/lib/nightAreas";
import { socialShellHref, type SocialPostsShellState } from "@/lib/socialShell";

const FARTHEST_AREA_KM = 25;

function nearestArea(lat: number, lng: number): NightAreaSlug | null {
  let nearest: { slug: NightAreaSlug; km: number } | null = null;
  for (const { areas } of nightAreasByCity()) {
    for (const { slug, centre } of areas) {
      const km = haversineKm([lng, lat], [centre.lng, centre.lat]);
      if (km <= FARTHEST_AREA_KM && (!nearest || km < nearest.km)) nearest = { slug, km };
    }
  }
  return nearest?.slug ?? null;
}

export default function SocialAreaField({ area }: { area: SocialPostsShellState["area"] }) {
  const router = useRouter();
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState("");

  function open(next: NightAreaSlug | null) {
    router.push<string>(socialShellHref({ tab: "posts", feed: "nearby", area: next }));
  }

  // The position picks an area on the device. Only that area's name goes in the address.
  function locate() {
    setNotice("");
    if (!("geolocation" in navigator)) {
      setNotice(nearMeLocationMessage("unsupported"));
      return;
    }
    setLocating(true);
    requestNearMePosition(null, ({ lat, lng }) => {
      setLocating(false);
      const slug = nearestArea(lat, lng);
      if (slug) open(slug);
      else setNotice("No area near you yet. Pick one from the list.");
    }, (error) => {
      setLocating(false);
      setNotice(nearMeLocationMessage(nearMeLocationFailure(error)));
    });
  }

  return (
    <div className="socialAreaTools">
    <label className="socialAreaField">
      <span>Nearby area</span>
      <select
        name="area"
        autoComplete="off"
        value={area ?? ""}
        onChange={(event) => open((event.currentTarget.value || null) as NightAreaSlug | null)}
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
    <Button type="button" variant="secondary" disabled={locating} onClick={locate}>{locating ? "Finding you…" : "Use my location"}</Button>
    {notice ? <p role="status">{notice}</p> : null}
    </div>
  );
}
