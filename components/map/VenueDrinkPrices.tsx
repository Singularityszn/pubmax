"use client";

import CommunityPriceReport from "@/components/map/CommunityPriceReport";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";

import PriceBadge from "@/components/PriceBadge";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import {
  type CommunityPrice,
} from "@/lib/communityPrice";
import {
  drinkLaneLogActionLabel,
  drinkLaneLogInvite,
  orderVenueDrinkPrices,
} from "@/lib/drinkLanes";
import type { DrinkCategory } from "@/lib/drinks";
import {
  drinkLensEmptyVenueNote,
  type VenuePriceReadStatus,
} from "@/lib/mapExperienceLens";

import { formatPrice } from "@/lib/venues";

import "./venueDrinkPrices.css";

/**
 * What drinkers have logged at ONE pub, one row per drink, the map's lane first.
 *
 * The sheet used to print a single community row: the freshest report of any
 * category. So a pub with a pint, a wine and a coffee on record showed one of
 * them, and which one depended on who logged last. A drinker reading a cocktail
 * map got a coffee figure at the top of the pub they had just tapped.
 *
 * Every row carries its OWN drink tag, its own figure, its own date and its own
 * standing, so no ordering can make one drink answer for another. The lane only
 * decides which row is read first, and its absence is what earns the one line
 * inviting a contribution.
 *
 * Deliberately UNGATED, like the row it replaces: this is what people reported,
 * so an uncorroborated figure still shows here in full.
 */
export default function VenueDrinkPrices({
  venueId,
  venueName,
  rows,
  activeLane,
  laneNoun,
  readStatus,
  laneLoggedPriceShown = false,
  absenceBelowPrice = false,
  inviteOwnedElsewhere = false,
  communityPrices,
  onLogPrice,
  canLog,
  part = "all",
}: {
  /**
   * The phone sheet prints the other drinks above its folds ("others") and
   * keeps the lane's row and its invite in the Price fold ("lane"), so no
   * figure prints twice.
   */
  part?: "all" | "lane" | "others";
  venueId: string;
  venueName: string;
  /** The pub's freshest community price per drink, unfiltered by trust. */
  rows: readonly CommunityPrice[] | undefined;
  /** Null when no category-level report can answer the selected drink. */
  activeLane: DrinkCategory | null;
  /** That lane inside a sentence: "no cocktail price logged here yet". */
  laneNoun: string;
  /** Still reading, could not read, or read and found none: three findings. */
  readStatus: VenuePriceReadStatus;
  /**
   * True when the price area below already prints a DRINKER'S OWN log for this
   * lane, as `venuePriceLaneIsDrinkerLog` decides it (lib/venuePriceLane.ts).
   *
   * A Pint Drop is a log, so "No beer price logged here yet" over one is untrue
   * (#1426 follow-up). The block holds that line rather than printing the figure a second
   * time, because one pub may never offer the same price twice.
   */
  laneLoggedPriceShown?: boolean;
  absenceBelowPrice?: boolean;
  /**
   * True when the Overview's price area below already renders the ONE price
   * door for this pub, or the composer that door opens is on screen. The
   * absence line stays; the invite and its button fold away, because the
   * captain's rule is one primary per screen (lib/pintTrust.ts,
   * `overviewPriceDoor`). Under a drink lens the area is hidden, so this block
   * keeps the lane's own door.
   */
  inviteOwnedElsewhere?: boolean;
  communityPrices: CommunityPricesState;
  /** Bring the composer under the reader's thumb, already on this drink. */
  onLogPrice: () => void;
  /** False where this venue takes no community price (a bar, a restaurant). */
  canLog: boolean;
}) {
  const ordered = orderVenueDrinkPrices(rows, activeLane);
  const others = ordered.filter((row) => !row.inActiveLane);
  const laneRow = ordered.find((row) => row.inActiveLane) ?? null;
  const onlyOthers = part === "others" || !activeLane;
  const lead = onlyOthers ? null : part === "lane" ? laneRow : ordered[0];
  const rest = part === "lane" ? [] : onlyOthers ? others : ordered.slice(1);
  // A beer figure wears its price BAND (lib/priceBand.ts); the pint terciles
  // say nothing about a wine or a cocktail, so every other row stays in ink.
  const bandArea = priceBandAreaForVenue(venueId);
  const beerBand = (category: string, priceGbp: number) =>
    category === "beer" ? priceBand(priceGbp, bandArea) : null;
  // The empty statement is the shared helper's, so a read that failed or one
  // still running can never settle as "nobody has logged this here".
  const laneEmptyNote =
    part === "others" || laneRow || laneLoggedPriceShown || absenceBelowPrice
      ? null
      : drinkLensEmptyVenueNote(laneNoun, readStatus);
  const invite =
    !activeLane || laneRow || laneLoggedPriceShown || !canLog || inviteOwnedElsewhere
      ? null
      : drinkLaneLogInvite(
          laneNoun,
          // One pub's own read is never partial: its rows arrive whole or not
          // at all, so the venue scale maps straight onto the index scale.
          readStatus,
        );

  if (!lead && rest.length === 0 && !laneEmptyNote) return null;

  return (
    <section
      className={part === "others" ? "venueDrinkPrices venueDrinkPrices--card" : "venueDrinkPrices"}
      aria-label={`Drink prices at ${venueName}`}
    >
      {lead ? (
        <div className="contributorPrice communityPriceRow">
          <PriceBadge variant="current" band={beerBand(lead.category, lead.price.priceGbp)}>
            {formatPrice(lead.price.priceGbp)}
          </PriceBadge>
          <small className="venueDrinkPriceTag">{lead.label}</small>
          <CommunityPriceReport
            price={lead.price}
            communityPrices={communityPrices}
            venueName={venueName}
          />
        </div>
      ) : null}

      {/* The pub's other drinks. Each is its own observation with its own tag,
          never a second reading of the figure above. */}
      {rest.length > 0 ? (
        <ul className="venueDrinkPricesList">
          {rest.map((row) => {
            return (
              <li key={`${venueId}-${row.category}`} className="venueDrinkPriceRow">
                <span className="venueDrinkPriceTag">{row.label}</span>
                <PriceBadge
                  className="venueDrinkPriceFigure"
                  band={beerBand(row.category, row.price.priceGbp)}
                >
                  {formatPrice(row.price.priceGbp)}
                </PriceBadge>
                <CommunityPriceReport
                  price={row.price}
                  communityPrices={communityPrices}
                  venueName={venueName}
                />
              </li>
            );
          })}
        </ul>
      ) : null}

      {laneEmptyNote ? (
        <div className="venueDrinkPricesEmpty">
          <p className="venueDrinkPricesEmptyNote" role="status">
            {laneEmptyNote}
          </p>
          {invite ? (
            <>
              <p className="venueDrinkPricesInvite">{invite}</p>
              <button
                type="button"
                className="venueDrinkPricesLog"
                onClick={onLogPrice}
              >
                {drinkLaneLogActionLabel(laneNoun)}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function VenueDrinkAbsence({
  rows,
  activeLane,
  laneNoun,
  readStatus,
}: {
  rows: readonly CommunityPrice[] | undefined;
  activeLane: DrinkCategory;
  laneNoun: string;
  readStatus: VenuePriceReadStatus;
}) {
  if (readStatus === "ready" || orderVenueDrinkPrices(rows, activeLane).some((row) => row.inActiveLane)) return null;
  return (
    <p className="venueDrinkAbsence" role="status">
      {drinkLensEmptyVenueNote(laneNoun, readStatus)}
    </p>
  );
}
