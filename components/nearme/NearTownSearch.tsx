"use client";

import { useEffect, useMemo, useState } from "react";

import PlaceIndexCredit from "@/components/city/PlaceIndexCredit";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { searchUkPlaces, type UkPlace } from "@/lib/ukPlaceSearch";
import { useUkPlaceIndex } from "@/lib/useUkPlaceIndex";

export default function NearTownSearch({ onChoose }: { onChoose: (place: UkPlace) => void }) {
  const [query, setQuery] = useState("");
  const { status, places, load } = useUkPlaceIndex();
  useEffect(() => { void load(); }, [load]);
  const typed = query.trim().length >= 2;
  const found = useMemo(() => (typed ? searchUkPlaces(query, places) : []), [places, query, typed]);
  return (
    <div className="nmnTownSearch">
      <SearchField autoFocus label="Search for a town or village" placeholder="Shrewsbury" autoComplete="off" spellCheck={false} value={query} onChange={setQuery} />
      <div aria-live="polite">
        {status === "error" ? (
          <>
            <p className="nmnSub">Town search isn’t available right now.</p>
            <Button type="button" variant="secondary" onClick={() => void load()}>Try again</Button>
          </>
        ) : !typed ? null : status !== "ready" ? <p className="nmnSub">Looking for towns…</p>
          : found.length === 0 ? <p className="nmnSub">We couldn’t find “{query.trim()}”. Check the spelling.</p> : (
            <ul className="nmnTownList">
              {found.map((place) => (
                <li key={`${place.search}-${place.lat}-${place.lng}`}>
                  <button type="button" onClick={() => onChoose(place)}>{place.name} <span>{place.context}</span></button>
                </li>
              ))}
            </ul>
          )}
      </div>
      {found.length > 0 ? <PlaceIndexCredit className="nmnSub" /> : null}
    </div>
  );
}
