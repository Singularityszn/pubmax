"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { CITIES } from "@/lib/cities";
import { mapHrefForCity } from "@/lib/cityPreference";
import type { NearArea } from "@/lib/nearAreas.server";
import { UK_TOWN_SEARCH_HREF } from "@/lib/ukNationalBrowse";
import type { SlimVenueLoadResult } from "@/lib/venuesSlim";

import { loadNearVenues } from "./loadNearVenues";
import NearCheapestAnything from "./NearCheapestAnything";

export default function RegionalPints({ area }: { area?: NearArea }) {
  const [data, setData] = useState<SlimVenueLoadResult | null>(null);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    if (!area) return;
    let current = true;
    loadNearVenues(area.cityId)
      .catch(() => ({ status: "unavailable" as const, rows: [] }))
      .then((result) => { if (current) setData(result); });
    return () => { current = false; };
  }, [area, attempt]);

  if (!area) return (
    <section className="nmn">
      <h1 className="nmnPlayfulTitle">We couldn’t find this area</h1>
      <p className="nmnSub">Choose an area above or <Link<typeof UK_TOWN_SEARCH_HREF> href={UK_TOWN_SEARCH_HREF}>search for a town</Link>.</p>
    </section>
  );

  const city = CITIES[area.cityId];
  return (
    <section className="nmn">
      <header className="nmnHead">
        <h1 className="nmnPlayfulTitle">{area.label}</h1>
        <p className="nmnSub">Walks start from the centre of this area.</p>
      </header>
      {!data ? <p role="status">Looking for listed pints…</p> : data.status === "unavailable" ? (
        <div className="nmnIntro">
          <p role="status">We couldn’t load prices for {city.displayName}.</p>
          <Button variant="secondary" type="button" onClick={() => {
            setData(null);
            retry((count) => count + 1);
          }}>Try again</Button>
        </div>
      ) : (
        <NearCheapestAnything centre={area.centre} venues={data.rows} lanes={{}} pintsOnly />
      )}
      <Button asChild variant="secondary">
        <Link<string> prefetch={false} href={mapHrefForCity(area.cityId)}>
          See pubs on the {city.displayName} map
        </Link>
      </Button>
    </section>
  );
}
