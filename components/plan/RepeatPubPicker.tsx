"use client";

import { Check, MapPin } from "lucide-react";
import { useEffect, useState } from "react";

import { NightFact } from "@/components/plan/nightScreen";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { isPlannablePubId, repeatPubArea, type RepeatPub } from "@/lib/repeatNight";
import { discardBody } from "@/lib/responseBody";

const MIN_QUERY = 2;
const DEBOUNCE_MS = 220;
const cityOf = (id: string) => cityIdFromVenueId(id) ?? DEFAULT_CITY_ID;

/** Search for a pub in the same city. A failed search says so. It never reads as "no such pub". */
export default function RepeatPubPicker({ current, busy, onPick }: {
  current: RepeatPub; busy: boolean; onPick: (pub: RepeatPub) => void;
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; pubs: RepeatPub[] | null } | null>(null);
  const wanted = query.trim();

  useEffect(() => {
    if (wanted.length < MIN_QUERY) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/venue-search?q=${encodeURIComponent(wanted)}`, { signal: controller.signal });
        if (!response.ok) {
          discardBody(response);
          setFound({ query: wanted, pubs: null });
          return;
        }
        const { venues } = await response.json() as { venues: { id: string; name: string; area?: string }[] };
        setFound({
          query: wanted,
          pubs: venues
            .filter(({ id }) => isPlannablePubId(id) && cityOf(id) === cityOf(current.venueId))
            .map(({ id, name, area }) => ({ venueId: id, name, area: repeatPubArea(id, area) })),
        });
      } catch {
        if (!controller.signal.aborted) setFound({ query: wanted, pubs: null });
      }
    }, DEBOUNCE_MS);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [wanted, current.venueId]);

  const settled = wanted.length >= MIN_QUERY && found?.query === wanted ? found : null;
  return (
    <>
      <label className="nightSheet__field">
        Pub name
        <input type="search" value={query} autoComplete="off" enterKeyHint="search" onChange={(event) => setQuery(event.target.value)} />
      </label>
      {settled?.pubs?.length ? (
        <ul className="nightSheet__list" aria-busy={busy}>
          {settled.pubs.map((pub) => (
            <li key={pub.venueId}>
              <NightFact icon={pub.venueId === current.venueId ? Check : MapPin} title={pub.name} detail={pub.area} onClick={() => onPick(pub)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="nightScreen__soft" role="status">
          {!settled ? "" : settled.pubs ? "No pub by that name here." : "Couldn’t search pubs just now. Try again."}
        </p>
      )}
    </>
  );
}
