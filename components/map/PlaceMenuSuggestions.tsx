import { BookOpen } from "lucide-react";
import { menuKindLabel } from "@/lib/menuPlaces";
import type { MenuPlace } from "@/lib/ukMenuLocations";

export function PlaceMenuSuggestions({ places, start, optionId, active, highlight, onPick }: {
  places: MenuPlace[];
  start: number;
  optionId: (index: number) => string;
  active: number;
  highlight: (index: number) => void;
  onPick: (place: MenuPlace) => void;
}) {
  if (!places.length) return null;
  return (
    <div role="group" aria-label="Drinks menus" className="mapSearchSuggestGroup">
      <p className="mapSearchSuggestGroupHead"><span>Drinks menus</span></p>
      {places.map((place, offset) => {
        const index = start + offset;
        return (
          <div key={place.id} id={optionId(index)} role="option" data-place-menu={place.id}
            aria-selected={active === index}
            className={`mapSearchSuggestRow${active === index ? " isActive" : ""}`}
            onMouseDown={(e) => e.preventDefault()}
            onPointerEnter={() => highlight(index)}
            onClick={() => onPick(place)}>
            <span className="mapSearchSuggestRowMain">
              <BookOpen size={16} aria-hidden="true" className="mapSearchSuggestRowIcon" />
              <span className="mapSearchSuggestRowName">{place.name}</span>
              <span className="mapSearchSuggestBorough">
                {menuKindLabel(place.kind)}{place.address && " · " + place.address}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
