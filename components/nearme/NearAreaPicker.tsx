"use client";

import { startTransition, useId, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { samePathWithQuery } from "@/lib/appLink";
import type { NearArea } from "@/lib/nearAreas.server";
import { CENTRAL_PATCH, NIGHT_PATCHES } from "@/lib/nightPatches";

import NearTownSearch from "./NearTownSearch";

export default function NearAreaPicker({ areas, value, onChoose }: { areas: NearArea[]; value: string; onChoose: () => void }) {
  const id = useId();
  const router = useRouter();
  const pathname = usePathname();
  const [searching, setSearching] = useState(false);
  const go = (chosen: Record<string, string>) => {
    if (!pathname) return;
    const params = new URLSearchParams(window.location.search);
    for (const key of ["locate", "patch", "place", "lat", "lng"]) params.delete(key);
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
      {searching ? <span>Town or village</span> : <label htmlFor={id}>Town or area</label>}
      <Button type="button" variant="ghost" onClick={() => setSearching(!searching)}>
        {searching ? "Choose from a list" : "Find a town"}
      </Button>
      {searching ? (
        <NearTownSearch onChoose={({ name, lat, lng }) => go({ place: name, lat: String(lat), lng: String(lng) })} />
      ) : (
        <select id={id} className="uiChip" value={value} onChange={(event) => go({ patch: event.target.value })}>
          <option disabled value="">Choose an area</option>
          <optgroup label="London">
            {[CENTRAL_PATCH, ...NIGHT_PATCHES].map(({ id, label }) =>
              <option key={id} value={id}>{label}</option>)}
          </optgroup>
          <optgroup label="Other towns and cities">
            {areas.map(({ slug, label }) => <option key={slug} value={slug}>{label}</option>)}
          </optgroup>
        </select>
      )}
    </div>
  );
}
