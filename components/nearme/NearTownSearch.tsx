"use client";

import { useEffect, useMemo, useState } from "react";

import PlaceIndexCredit from "@/components/city/PlaceIndexCredit";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { CHAIN_ONLY_COPY, type Hotel } from "@/lib/hotels";
import { searchUkPlaces, type UkPlace } from "@/lib/ukPlaceSearch";
import { useHotelMatches } from "@/lib/useHotels";
import { useUkPlaceIndex } from "@/lib/useUkPlaceIndex";

export default function NearTownSearch({ onChoose, onChooseHotel }: {
  onChoose: (place: UkPlace) => void; onChooseHotel: (hotel: Hotel) => void;
}) {
  const [query, setQuery] = useState("");
  const { status, places, load } = useUkPlaceIndex();
  useEffect(() => { void load(); }, [load]);
  const typed = query.trim().length >= 2;
  const found = useMemo(() => (typed ? searchUkPlaces(query, places) : []), [places, query, typed]);
  const { matches: { hotels, chainOnly }, loading, failed: hotelsFailed, retry } = useHotelMatches(query.trim());
  const searching = status !== "ready" || loading;
  return (
    <div className="nmnTownSearch">
      <SearchField autoFocus label="Search for a town, village or hotel" placeholder="Shrewsbury or Premier Inn Euston" autoComplete="off" spellCheck={false} value={query} onChange={setQuery} />
      <div aria-live="polite">
        {status === "error" ? (
          <>
            <p className="nmnSub">Town search isn’t available right now.</p>
            <Button type="button" variant="secondary" onClick={() => void load()}>Try again</Button>
          </>
        ) : !typed || (hotelsFailed && !found.length) ? null : found.length + hotels.length === 0 ? (
          <p className="nmnSub">{searching ? "Looking…" : `We couldn’t find “${query.trim()}”. Check the spelling.`}</p>
        ) : (
          <>
            {chainOnly && <p className="nmnSub">{CHAIN_ONLY_COPY}</p>}
            <ul className="nmnTownList">
              {found.map((place) => (
                <li key={`${place.search}-${place.lat}-${place.lng}`}>
                  <button type="button" onClick={() => onChoose(place)}>{place.name} <span>{place.context}</span></button>
                </li>
              ))}
              {hotels.map((hotel) => (
                <li key={hotel.id}>
                  <button type="button" onClick={() => onChooseHotel(hotel)}>{hotel.name} <span>{hotel.area}</span></button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {typed && status !== "error" && hotelsFailed ? (
        <div role="status">
          <p className="nmnSub">Hotel search isn’t available right now.</p>
          <Button type="button" variant="secondary" onClick={retry}>Try again</Button>
        </div>
      ) : null}
      {found.length + hotels.length > 0 ? <PlaceIndexCredit className="nmnSub" /> : null}
    </div>
  );
}
