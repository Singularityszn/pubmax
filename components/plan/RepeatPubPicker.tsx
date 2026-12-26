"use client";

import { Check, MapPin } from "lucide-react";
import { useState } from "react";

import { NightFact } from "@/components/plan/nightScreen";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { usePlanPubSearch } from "@/components/plan/usePlanPubSearch";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { repeatPubArea, type RepeatPub } from "@/lib/repeatNight";

export default function RepeatPubPicker({ current, busy, onPick }: {
  current: RepeatPub; busy: boolean; onPick: (pub: RepeatPub) => void;
}) {
  const [query, setQuery] = useState("");
  const city = isNationalBaseVenueId(current.venueId) ? undefined : cityIdFromVenueId(current.venueId) ?? DEFAULT_CITY_ID;
  const { pubs, loading, failed } = usePlanPubSearch(query, city);
  const choices = pubs.map(({ id, name, address }) => ({ venueId: id, name, area: repeatPubArea(id, address) }));
  return (
    <>
      <label className="nightSheet__field">
        Pub name
        <input type="search" value={query} autoComplete="off" enterKeyHint="search" onChange={(event) => setQuery(event.target.value)} />
      </label>
      {choices.length ? (
        <ul className="nightSheet__list" aria-busy={busy}>
          {choices.map((pub) => (
            <li key={pub.venueId}>
              <NightFact icon={pub.venueId === current.venueId ? Check : MapPin} title={pub.name} detail={pub.area} onClick={() => onPick(pub)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="nightScreen__soft" role="status">
          {loading || query.trim().length < 2 ? "" : failed ? "Couldn’t search pubs just now. Try again." : "No pub by that name here."}
        </p>
      )}
    </>
  );
}
