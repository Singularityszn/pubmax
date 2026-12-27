"use client";

import { PlusCircle } from "lucide-react";

import { nationalRouteVenue } from "@/components/map/route/nationalRouteVenue";
import { basePlaceNameTier, prepareMapSearchQuery } from "@/lib/mapSearchNameMatch";
import { localPintSearchRows, readMapSearchView } from "@/lib/mapSearchView";
import { currencyForVenueId } from "@/lib/formatGbp";
import type { UkBasePubListRow } from "@/lib/mapVenueList";
import { linkedPlanPubId } from "@/lib/venuePlanDoor";
import { formatPrice, type Venue } from "@/lib/venues";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { mapPlanDrinkPriceDescription, type MapPlanDrinkPresentation } from "@/lib/mapPlanDrinkPresentation";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { CategoryPriceIndexStatus } from "@/lib/mapExperienceLens";

// ponytail: cap the keyboard picker render; search narrows the rest.
const PICKER_LIMIT = 40;

type VenuePickerProps = {
  filteredVenues: Venue[];
  searchQuery?: string;
  emptyState?: React.ReactNode;
  nationalRows?: readonly UkBasePubListRow[];
  pintPrice: (venue: Venue) => number | null;
  drinkPresentation?: MapPlanDrinkPresentation | null;
  drinkPrices?: ReadonlyMap<string, MapLensPrice> | null;
  drinkPriceStatus?: CategoryPriceIndexStatus;
  builtIds: string[];
  route: readonly Venue[];
  onToggleStop: (id: string) => void;
};

function matchingPubs(rows: readonly UkBasePubListRow[], search: string) {
  const view = readMapSearchView(search);
  const local = localPintSearchRows(view, undefined, rows);
  const name = local ? null : prepareMapSearchQuery(view.nameText);
  return (local ?? rows).filter(({ pub }) =>
    linkedPlanPubId(pub) === pub.id && (!name || basePlaceNameTier(pub, name) !== null),
  );
}

export default function VenuePicker({
  filteredVenues, nationalRows, searchQuery, emptyState,
  pintPrice,
  drinkPresentation,
  drinkPrices,
  drinkPriceStatus,
  builtIds,
  route,
  onToggleStop,
}: VenuePickerProps) {
  const local = nationalRows && matchingPubs(nationalRows, searchQuery ?? "");
  const matches = local ? local.slice(0, PICKER_LIMIT).map(({ pub }) => nationalRouteVenue(pub)) : filteredVenues.slice(0, PICKER_LIMIT);
  const resultCount = local?.length ?? filteredVenues.length;
  // A shard refresh can move a picked pub out of the first 40 results.
  const extraStops = route.filter((stop) =>
    builtIds.includes(stop.id) && !matches.some((venue) => venue.id === stop.id),
  );
  return (
    <section className="venuePicker">
      <div className="inspectorTitle">
        <PlusCircle size={16} />
        <span>Add stops</span>
      </div>
      <p className="description muted">
        Add a pub from your results or remove a stop. Search or filter to narrow the list.
      </p>
      <ul className="venuePickerList">
        {[...extraStops, ...matches].map((venue) => {
          const inCrawl = builtIds.includes(venue.id);
          return (
            <li key={venue.id}>
              <button
                type="button"
                aria-pressed={inCrawl}
                onClick={() => onToggleStop(venue.id)}
              >
                <span>
                  <strong>{venue.name}</strong>
                  <small>
                    {drinkPresentation
                      ? mapPlanDrinkPriceDescription(drinkPresentation, venue.id, drinkPrices, drinkPriceStatus)
                      : formatPrice(pintPrice(venue), currencyForVenueId(venue.id))} ·{" "}
                    {venueAreaLabel(venue)}
                  </small>
                </span>
                <span className="pickAction">{inCrawl ? "Remove" : "Add"}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {resultCount > PICKER_LIMIT ? (
        <small className="pickerNote">
          Showing {PICKER_LIMIT} of {resultCount} matches. Narrow the search to see more.
        </small>
      ) : null}
      {resultCount === 0 ? emptyState : null}
    </section>
  );
}
