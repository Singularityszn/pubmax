"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { CITIES, enabledCityContainingPoint } from "@/lib/cities";
import { mapHrefForCity } from "@/lib/cityPreference";
import type { NearArea } from "@/lib/nearAreas.server";
import { ukPlaceMapUrl } from "@/lib/ukPlaceMapArrival";
import { indexedUkPlace } from "@/lib/ukPlaceSearch";
import { useUkPlaceIndex } from "@/lib/useUkPlaceIndex";

import NearDrinks from "./NearDrinks";

type Query = Pick<URLSearchParams, "get" | "has">;
type Place = { label: string; centre: { lat: number; lng: number }; map: { href: Route; label: string } };

function PlacePints({ place }: { place: Place | null }) {
  if (!place) return (
    <section className="nmn">
      <h1 className="nmnPlayfulTitle">We couldn’t find this area</h1>
      <p className="nmnSub">Choose an area or find a town above.</p>
    </section>
  );
  return (
    <section className="nmn">
      <header className="nmnHead">
        <h1 className="nmnPlayfulTitle">{place.label}</h1>
        <p className="nmnSub">Walks start from the centre.</p>
      </header>
      <NearDrinks centre={place.centre} />
      <Button asChild variant="secondary">
        <Link<string> prefetch={false} href={place.map.href}>
          See pubs on the {place.map.label} map
        </Link>
      </Button>
    </section>
  );
}

/** The area that the address names: one of ours, or any town or village in the place index. */
export default function RegionalPints({ area, query }: { area?: NearArea; query: Query }) {
  if (query.has("place") && !query.has("patch")) return <TownPints query={query} />;
  return <PlacePints place={area ? {
    label: area.label, centre: area.centre,
    map: { href: mapHrefForCity(area.cityId), label: CITIES[area.cityId].displayName },
  } : null} />;
}

function TownPints({ query }: { query: Query }) {
  const { status, places, load } = useUkPlaceIndex();
  useEffect(() => { void load(); }, [load]);
  if (status === "error") return (
    <section className="nmn">
      <p role="status">Couldn’t load this town.</p>
      <Button type="button" variant="secondary" onClick={() => void load()}>Try again</Button>
    </section>
  );
  if (status !== "ready") return <section className="nmn"><p role="status">Finding the town…</p></section>;
  const town = indexedUkPlace(query, places);
  if (!town) return <PlacePints place={null} />;
  // The town map refuses a place inside one of our cities, so Didsbury opens Manchester.
  const city = enabledCityContainingPoint(town.lat, town.lng);
  return <PlacePints place={{
    label: town.name, centre: town,
    map: city ? { href: mapHrefForCity(city.id), label: city.displayName } : { href: ukPlaceMapUrl(town), label: town.name },
  }} />;
}
