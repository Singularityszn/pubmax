"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import MapSpotChoices, { type MapSpotChoicesProps } from "./MapSpotChoices";
import { LocateFixed, Search } from "lucide-react";

import { clearMapChosenArea } from "@/lib/mapChosenArea";
import { useDestinationIntent } from "./useDestinationIntent";
import { useOfflineAreas } from "./useOfflineAreas";
import SheetStepProgress, { type SheetStep } from "@/components/ui/sheetStepProgress";
import { pubPostalCode } from "@/lib/pubPostalCode.mjs";
import { isMapPostcodeDistrict } from "@/lib/mapSearchRecovery";
import { UK_TOWN_SEARCH_HREF } from "@/lib/ukNationalBrowse";
import { holdMapAreaPickerPrompts } from "@/lib/mapFirstVisitArrivalGate";

import { CITIES, type CityId } from "@/lib/cities";
import type { Locality } from "@/lib/localities";
import {
  filterChooseAreaNeighbourhoods,
  londonNeighbourhoodRows,
  otherCityRows,
  type ChooseAreaNeighbourhood,
} from "@/lib/mapAreaPicker";
import type { Venue } from "@/lib/venues";
import type { MapChosenNamedPlace } from "@/lib/mapChosenArea";
import type { DrinkCategory } from "@/lib/drinks";
import type { SavedDrink } from "@/lib/savedDrinkPreference";

const SavedMapChoices = dynamic(() => import("./SavedMapChoices"), { ssr: false });

import "./chooseAreaSheet.css";

/** Opening flow: arrival ask, area pick, live map (this sheet is step 2 of 3). */
const OPENING_STEPS: readonly SheetStep[] = [
  { label: "Start", state: "settled" },
  { label: "Area", state: "current" },
  { label: "Map", state: "upcoming" },
];

export type ChooseAreaPick =
  | { kind: "near-me" }
  | { kind: "saved-area"; area: MapChosenNamedPlace }
  | { kind: "night-area"; row: ChooseAreaNeighbourhood }
  | { kind: "city"; cityId: CityId; name: string };

type ChooseAreaSheetProps = {
  spots?: Omit<MapSpotChoicesProps, "cityId">;
  cityId: CityId;
  venues: readonly Venue[];
  localities?: readonly Locality[];
  /** Areas whose shards have all landed, so their pub count is the whole truth. */
  completeCountSlugs?: ReadonlySet<string> | null;
  locationNote?: string | null;
  locationBusy?: boolean;
  /** True only when the arrival card opened this sheet as the opening flow's area step. */
  showOpeningProgress?: boolean;
  onPick: (pick: ChooseAreaPick) => void;
  drinkLane?: DrinkCategory;
  noAlcoholView?: boolean;
  onShowDrink?: (saved: SavedDrink) => void;
};

function pubCountLabel(count: number): string {
  if (count === 1) return "1 pub";
  return `${count} pubs`;
}

export default function ChooseAreaSheet({
  cityId,
  venues,
  localities = [],
  completeCountSlugs = null,
  spots,
  locationNote,
  locationBusy = false,
  showOpeningProgress = false,
  onPick,
  drinkLane,
  noAlcoholView = false,
  onShowDrink,
}: ChooseAreaSheetProps) {
  useEffect(() => holdMapAreaPickerPrompts(), []);
  const destination = useDestinationIntent();
  const offline = useOfflineAreas();
  const [query, setQuery] = useState("");
  const neighbourhoods = useMemo(
    () => londonNeighbourhoodRows(venues, cityId, completeCountSlugs),
    [cityId, completeCountSlugs, venues],
  );
  const filtered = useMemo(
    () => filterChooseAreaNeighbourhoods(neighbourhoods, query, localities),
    [localities, neighbourhoods, query],
  );
  const cities = useMemo(() => otherCityRows(cityId), [cityId]);
  const searchExample = neighbourhoods[0]?.name;

  return (
    <div className="chooseAreaSheet">
      {showOpeningProgress ? (
        <SheetStepProgress steps={OPENING_STEPS} label="Opening progress" variant="map" />
      ) : null}
      {spots ? <MapSpotChoices cityId={cityId} {...spots} /> : null}
      {destination ? <button type="button" className="chooseAreaRow" onClick={() => clearMapChosenArea()}>Clear destination</button> : null}
      <SavedMapChoices cityId={cityId} drinkLane={drinkLane} noAlcoholView={noAlcoholView} onShowDrink={onShowDrink} onPick={onPick} />
      <div className="chooseAreaSearch">
        <label htmlFor="choose-area-search">Search areas</label>
        <input
          id="choose-area-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchExample ? `${searchExample}…` : undefined}
          autoComplete="off"
        />
      </div>
      {query.trim() && filtered.length === 0 ? (
        <div className="chooseAreaNote" role="status">
          <p>{isMapPostcodeDistrict(query) || pubPostalCode(query)
            ? "Try an area name here, or a full postcode or Eircode in map search."
            : "No match. Try a nearby area."}</p>
          <button type="button" className="chooseAreaRow" onClick={() => setQuery("")}>Show all areas</button>
        </div>
      ) : null}
      {locationNote ? <p className="chooseAreaNote">{locationNote}</p> : null}
      {offline.status}
      <section aria-labelledby="choose-area-city">
        <h3 id="choose-area-city" className="chooseAreaSectionTitle">
          {CITIES[cityId].displayName}
        </h3>
        <ul className="chooseAreaList">
          <li>
            <button
              type="button"
              className="chooseAreaRow"
              disabled={locationBusy}
              onClick={() => onPick({ kind: "near-me" })}
            >
              <span className="chooseAreaRowName">
                <LocateFixed size={16} aria-hidden="true" />{" "}
                {locationBusy ? "Locating" : "Near me"}
              </span>
            </button>
          </li>
          <li>
            <Link<string> className="chooseAreaRow" prefetch={false} href={UK_TOWN_SEARCH_HREF}>
              <span className="chooseAreaRowName">
                <Search size={16} aria-hidden="true" /> Search a town
              </span>
            </Link>
          </li>
          {filtered.map((row) => (
            <li key={row.slug} className="chooseAreaOption">
              <button
                type="button"
                className="chooseAreaRow"
                onClick={() => onPick({ kind: "night-area", row })}
              >
                <span className="chooseAreaRowName">{row.name}</span>
                {row.pubCount !== null && row.pubCount > 0 ? (
                  <span className="chooseAreaRowMeta">{pubCountLabel(row.pubCount)}</span>
                ) : null}
              </button>
              {offline.control(row)}
            </li>
          ))}
        </ul>
      </section>
      {cities.length > 0 ? (
        <section aria-labelledby="choose-area-cities">
          <h3 id="choose-area-cities" className="chooseAreaSectionTitle">
            Other cities
          </h3>
          <ul className="chooseAreaList">
            {cities.map((city) => (
              <li key={city.cityId}>
                <button
                  type="button"
                  className="chooseAreaRow"
                  onClick={() =>
                    onPick({ kind: "city", cityId: city.cityId, name: city.name })
                  }
                >
                  <span className="chooseAreaRowName">{city.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
