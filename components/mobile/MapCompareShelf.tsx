"use client";

import { useContext, useMemo, type ReactNode } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { List } from "lucide-react";

import { UnpricedView } from "@/components/map/twentyBuys/BudgetContext";
import { NO_PINT_PRICES } from "@/lib/mapVenueList";
import { useEuroLimit } from "@/components/map/usePintBudgetChoices";
import { Chip } from "@/components/ui/chip";
import { formatMoney } from "@/lib/formatGbp";
import { drinkComparePair, drinkCompareRows } from "@/lib/mapDrinkCompare";
import { formatLogNearbyDistance } from "@/lib/mapLogIntent";
import type { PhoneMapVenueListInput } from "@/lib/mapPhoneVenueList";
import type { MapVenueListSortMode, UkBasePubListModel } from "@/lib/mapVenueList";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import MapVenueThumbnail from "./MapVenueThumbnail";
import "./mapCompareShelf.css";

/** Two frames of a pan apart, so a moving map never re-reads every pub in view. */
const SETTLE_MS = 250;

export type MapCompare = {
  input: PhoneMapVenueListInput;
  base: UkBasePubListModel;
  /** What a pint price is called on this map. */
  pintLabel: string;
  maxPence: number | null;
  /** False while distances run from the middle of the map, because we do not know where the reader is. */
  located: boolean;
  sort: MapVenueListSortMode;
  onSort: (sort: MapVenueListSortMode) => void;
  onVenue: (id: string) => void;
  onBasePub: (pub: UkBasePub) => void;
  onPrefetch: (id: string) => void;
};

/** The resting phone map's comparison: the closest pub beside the lowest price. */
export default function MapCompareShelf({ compare, onList, fallback }: {
  compare: MapCompare;
  onList: () => void;
  /** What the dock holds while nothing in view has a price to compare. */
  fallback: ReactNode;
}) {
  const { input, base, pintLabel, maxPence, located, sort, onSort, onVenue, onBasePub, onPrefetch } = compare;
  const { limit } = useEuroLimit();
  const live = useMemo(() => ({ input, base, pintLabel, maxPence, limit }), [base, input, limit, maxPence, pintLabel]);
  const settled = useDebouncedValue(live, SETTLE_MS);
  const rows = useMemo(() => drinkCompareRows({
    venues: settled.input[0], origin: settled.input[1], lensPrices: settled.input[3] ?? null,
    signals: settled.input[7] ?? null, zoneIndex: settled.input[8] ?? null,
    baseRows: settled.base.rows, cafes: settled.input[11] ?? undefined, maxPence: settled.maxPence, pintLabel: settled.pintLabel,
  }), [settled]);
  const from = located ? "" : " from map centre";
  const picks = useMemo(() => drinkComparePair(rows, sort), [rows, sort]);
  if (useContext(UnpricedView)) return <div className="mapCompareShelf">
    <div className="mapCompareControls mapCompareEmpty"><span role="status">{NO_PINT_PRICES}</span>{fallback}</div>
  </div>;
  // A pan can wait. Never offer the previous drink or price range during that wait.
  if (picks.length === 0 || settled.pintLabel !== pintLabel || settled.maxPence !== maxPence || settled.limit !== limit) return fallback;
  return (
    <div className="mapCompareShelf">
      <div className="mapCompareControls">
        <div role="group" aria-label="Compare by" className="mapCompareSort">
          <Chip aria-pressed={sort === "nearest"} onClick={() => onSort("nearest")}>Closest</Chip>
          <Chip aria-pressed={sort === "cheapest"} onClick={() => onSort("cheapest")}>Lowest price</Chip>
        </div>
        <button type="button" className="mapCompareList" onClick={onList}>
          <List size={ICON_SIZE.inline} aria-hidden="true" />
          Find pubs
        </button>
      </div>
      <ul className="mapCompareRows" aria-label="Places to compare">
        {picks.map((pick) => (
          <li key={pick.id}>
            <button type="button" className="mapCompareRow" data-venue-id={pick.id}
              onPointerEnter={() => { if (!pick.basePub && !pick.cafe) onPrefetch(pick.id); }}
              onClick={() => (pick.basePub ? onBasePub(pick.basePub) : onVenue(pick.id))}>
              <MapVenueThumbnail name={pick.name} venueId={pick.basePub || pick.cafe ? undefined : pick.id} />
              <span className="mapCompareInfo">
                <strong>{pick.name}</strong>
                <small><span>{formatLogNearbyDistance(pick.distanceKm)}{from}{pick.serving ? " ·" : ""}</span>{pick.serving ? <> <span>{pick.serving}</span></> : null}</small>
              </span>
              <span className="mapComparePrice">
                <strong>{formatMoney(pick.price, pick.basePub?.currency)}</strong>
                <small>{pick.note}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
