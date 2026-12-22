"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { basePubPint } from "@/lib/loggedPints";
import { buildUkBasePubListModel } from "@/lib/mapVenueList";
import { MAP_RECOVERY_RADIUS_KM, RECOVERY_LIMIT } from "@/lib/mapRecovery";
import { SAVED_ONLY_EMPTY_NOTE } from "@/lib/savedOnlyFilter";
import { boundsForRadius } from "@/lib/slimShards";
import { ukBasePubsForDrawableVenues, type UkBasePub, type UkBaseLoader } from "@/lib/ukBasePubs";
import { UK_TOWN_SEARCH_HREF } from "@/lib/ukNationalBrowse";

export type UkRecovery = {
  local: boolean;
  enabled: boolean;
  pubs: UkBasePub[];
  maxPrice: number | null;
  hides?: (pub: UkBasePub) => boolean;
  savedIds: ReadonlySet<string> | null;
  onSelect: (pub: UkBasePub) => void;
};

function nearby(pubs: UkBasePub[], center: [number, number], { maxPrice, hides, savedIds }: UkRecovery) {
  const drawn = ukBasePubsForDrawableVenues(hides ? pubs.filter((pub) => !hides(pub)) : pubs, new Set(), maxPrice);
  const eligible = drawn.filter((pub) => basePubPint(pub) &&
    (!savedIds || savedIds.has(pub.id) || (pub.curatedVenueId && savedIds.has(pub.curatedVenueId))));
  return buildUkBasePubListModel(eligible, center, RECOVERY_LIMIT)
    .rows.filter((row) => row.distanceKm !== undefined && row.distanceKm <= MAP_RECOVERY_RADIUS_KM);
}

// A failed canvas cannot stream the UK cells. Read just the selected area,
// and only for the permanent fallback. The slow-loading banner uses held rows.
export default function UkMapRecoveryRows({ uk, center, label, loader, failedCanvas }: {
  uk: UkRecovery;
  center: [number, number];
  label: string;
  loader: UkBaseLoader;
  failedCanvas: boolean;
}) {
  const [lng, lat] = center;
  const held = uk.local && uk.enabled ? nearby(uk.pubs, center, uk) : [];
  const noSaved = uk.savedIds?.size === 0;
  const read = failedCanvas && uk.local && uk.enabled && !noSaved && !held.length;
  const [result, setResult] = useState<Awaited<ReturnType<UkBaseLoader["pubsForBounds"]>>>();
  useEffect(() => {
    if (!read) return;
    let active = true;
    void loader.pubsForBounds(boundsForRadius(lat, lng, MAP_RECOVERY_RADIUS_KM))
      .then((next) => { if (active) setResult(next); });
    return () => { active = false; };
  }, [read, lat, lng, loader]);

  const rows = read && result ? nearby(result.pubs, center, uk) : held;
  const note = noSaved ? SAVED_ONLY_EMPTY_NOTE : !uk.local ? "Choose a town to see local pubs." : !uk.enabled ? "Search for a pub to check its menu."
    : result?.status === "unavailable" ? "We couldn’t load nearby prices."
      : !result ? "Looking for nearby pint prices…" : "No listed pints match this view.";
  return (
    <section className="mapRecoveryRows" aria-label="Nearby prices">
      {rows.length ? (
        <>
          <p>Listed pints within {MAP_RECOVERY_RADIUS_KM} km of {label}.</p>
          <ul className="mapFallbackVenues">
            {rows.map((row) => (
              <li key={row.id}>
                <button type="button" className="mapFallbackVenue" onClick={() => uk.onSelect(row.pub)}>
                  <span className="mapFallbackVenueName">{row.name}</span>
                  <span className="mapFallbackVenueMeta">{row.priceLabel}</span>
                </button>
              </li>
            ))}
          </ul>
          {read && result?.status === "unavailable" ? <p>Some prices could not load.</p> : null}
        </>
      ) : (
        <>
          <p role="status">{note}</p>
          <Link<string> className="mapFallbackBrowse" prefetch={false} href={UK_TOWN_SEARCH_HREF}>Find a town</Link>
        </>
      )}
    </section>
  );
}
