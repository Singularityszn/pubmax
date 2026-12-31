"use client";

import Link from "next/link";
import { startTransition, useId, useMemo } from "react";
import { usePathname, useRouter } from "next/navigation";

import { samePathWithQuery } from "@/lib/appLink";
import { UK_TOWN_SEARCH_HREF } from "@/lib/ukNationalBrowse";
import type { NearArea } from "@/lib/nearAreas.server";
import { haversineKm } from "@/lib/haversine";
import { CENTRAL_PATCH, NIGHT_PATCHES } from "@/lib/nightPatches";
import { useReaderPlace } from "@/lib/readerPlace";

const CLOSEST_SHOWN = 5;
const LONDON_AREAS = [CENTRAL_PATCH, ...NIGHT_PATCHES];

export default function NearAreaPicker({ areas, value, onChoose }: { areas: NearArea[]; value: string; onChoose: () => void }) {
  const id = useId();
  const router = useRouter();
  const pathname = usePathname();
  const here = useReaderPlace();
  const closest = useMemo(() => {
    if (!here) return [];
    const km = (lat: number, lng: number) => haversineKm([here.lng, here.lat], [lng, lat]);
    return [
      ...LONDON_AREAS.map(({ id, label, lat, lng }) => ({ id, label, km: km(lat, lng) })),
      ...areas.map(({ slug, label, centre }) => ({ id: slug, label, km: km(centre.lat, centre.lng) })),
    ].sort((a, b) => a.km - b.km).slice(0, CLOSEST_SHOWN);
  }, [areas, here]);
  const further = (areaId: string) => !closest.some(({ id }) => id === areaId);
  return (
    <div className="nmnAreaPicker">
      <label htmlFor={id}>Town or area</label>
      <Link className="nmnFirstRunLink" href={`${UK_TOWN_SEARCH_HREF}#places-uk-title`} prefetch={false}>
        Find a town
      </Link>
      <select id={id} className="uiChip" value={value} onChange={(event) => {
        if (!pathname) return;
        const params = new URLSearchParams(window.location.search);
        params.delete("locate");
        params.set("mode", "pint");
        params.set("patch", event.target.value);
        // One transition, so the page does not answer for the old address in between.
        startTransition(() => {
          onChoose();
          router.push<string>(samePathWithQuery(pathname, params.toString()), { scroll: false });
        });
      }}>
        <option disabled value="">{here?.name ?? "Choose an area"}</option>
        {closest.length > 0 && (
          <optgroup label="Closest to you">
            {closest.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </optgroup>
        )}
        <optgroup label="London">
          {LONDON_AREAS.filter(({ id }) => further(id)).map(({ id, label }) =>
            <option key={id} value={id}>{label}</option>)}
        </optgroup>
        <optgroup label="Other towns and cities">
          {areas.filter(({ slug }) => further(slug)).map(({ slug, label }) => <option key={slug} value={slug}>{label}</option>)}
        </optgroup>
      </select>
    </div>
  );
}
