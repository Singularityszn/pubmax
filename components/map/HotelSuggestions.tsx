import { BedDouble } from "lucide-react";

import { CHAIN_ONLY_COPY, type Hotel, type HotelMatches } from "@/lib/hotels";
import { ICON_SIZE } from "@/lib/iconScale";

/** Hotels in the map search. A hotel opens the pubs closest to its door. */
export default function HotelSuggestions({ matches: { hotels, chainOnly }, start, optionId, active, highlight, onPick }: {
  matches: HotelMatches;
  start: number;
  optionId: (index: number) => string;
  active: number;
  highlight: (index: number) => void;
  onPick: (hotel: Hotel) => void;
}) {
  if (!hotels.length) return null;
  return (
    <div role="group" aria-label="Pubs near a hotel" className="mapSearchSuggestGroup">
      <p className="mapSearchSuggestGroupHead"><span>Pubs near a hotel</span></p>
      {chainOnly && <p className="mapSearchSuggestGroupNote">{CHAIN_ONLY_COPY}</p>}
      {hotels.map((hotel, offset) => {
        const index = start + offset;
        return (
          <div key={hotel.id} id={optionId(index)} role="option" aria-selected={active === index}
            className={`mapSearchSuggestRow${active === index ? " isActive" : ""}`}
            onMouseDown={(event) => event.preventDefault()}
            onPointerEnter={() => highlight(index)}
            onClick={() => onPick(hotel)}>
            <span className="mapSearchSuggestRowMain">
              <BedDouble size={ICON_SIZE.inline} aria-hidden="true" className="mapSearchSuggestRowIcon" />
              <span className="mapSearchSuggestRowName">{hotel.name}</span>
              <span className="mapSearchSuggestBorough">{hotel.area}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
