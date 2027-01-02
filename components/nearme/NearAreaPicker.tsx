"use client";

import { startTransition, useId, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { samePathWithQuery } from "@/lib/appLink";
import type { NearArea } from "@/lib/nearAreas.server";
import { haversineKm } from "@/lib/haversine";
import { CENTRAL_PATCH, NIGHT_PATCHES } from "@/lib/nightPatches";
import { useReaderPlace } from "@/lib/readerPlace";

import NearTownSearch from "./NearTownSearch";

const CLOSEST_SHOWN = 5;
const CLOSEST_WITHIN_KM = 80;
const LONDON_AREAS = [CENTRAL_PATCH, ...NIGHT_PATCHES];

/** `town` is a town the visitor searched for. It is not one of the listed areas. */
export default function NearAreaPicker({ areas, value, town, onChoose }: {
  areas: NearArea[]; value: string; town: string | null; onChoose: () => void;
}) {
  const id = useId();
  const router = useRouter();
  const pathname = usePathname();
  const [searching, setSearching] = useState(false);
  const here = useReaderPlace();
  const closest = useMemo(() => {
    if (!here) return [];
    const km = (lat: number, lng: number) => haversineKm([here.lng, here.lat], [lng, lat]);
    return [
      ...LONDON_AREAS.map(({ id, label, lat, lng }) => ({ id, label, km: km(lat, lng) })),
      ...areas.map(({ slug, label, centre }) => ({ id: slug, label, km: km(centre.lat, centre.lng) })),
    ].filter(({ km }) => km <= CLOSEST_WITHIN_KM).sort((a, b) => a.km - b.km).slice(0, CLOSEST_SHOWN);
  }, [areas, here]);
  const further = (areaId: string) => !closest.some(({ id }) => id === areaId);
  const go = (chosen: Record<string, string>) => {
    if (!pathname) return;
    const params = new URLSearchParams(window.location.search);
    for (const key of ["locate", "patch", "place", "hotel", "lat", "lng"]) params.delete(key);
    params.set("mode", "pint");
    for (const [key, text] of Object.entries(chosen)) params.set(key, text);
    // One transition, so the page does not answer for the old address in between.
    startTransition(() => {
      setSearching(false);
      onChoose();
      router.push<string>(samePathWithQuery(pathname, params.toString()), { scroll: false });
    });
  };
  return (
    <div className="nmnAreaPicker">
      {searching ? <span>Town, village or hotel</span> : <label htmlFor={id}>Town or area</label>}
      <Button type="button" variant="ghost" onClick={() => setSearching(!searching)}>
        {searching ? "Choose from a list" : "Find a town or hotel"}
      </Button>
      {searching ? (
        <NearTownSearch onChooseHotel={({ id }) => go({ hotel: id })}
          onChoose={({ name, lat, lng }) => go({ place: name, lat: String(lat), lng: String(lng) })} />
      ) : (
        <select id={id} className="uiChip" value={value} onChange={(event) => go({ patch: event.target.value })}>
          <option disabled value="">{town ?? here?.name ?? "Choose an area"}</option>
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
      )}
    </div>
  );
}
