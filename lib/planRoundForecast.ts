// The round at one stop, from the prices the pub's own record lists.
//
// Review item B6. For each crew member who picked a usual drink
// (lib/planUsualDrink.ts), the figure this pub lists for that drink, with the
// day it was read, or nothing. The total adds the listed figures and says how
// many of the round's drinks it covers, because a total over three of four
// drinks is not the price of four.
//
// FOUR RULES.
// 1. LISTED ONLY. The beer figure is the pub's pint price lane, taken only
//    where that lane is a listed or sourced price with a read day
//    (lib/venuePriceLane.ts decides the lane; this module only accepts or
//    declines it). A modelled estimate, a drinker report waiting for a second
//    drinker, a disputed split and an aged report are not listed prices, so
//    they print "not listed" here.
// 2. THE SERVING IS STATED, NEVER INFERRED. A wine figure is a menu row whose
//    own serving field says 175 ml (`measureFromServingSize`). A row with no
//    stated size, or another size, is not a 175 ml glass and is never scaled
//    into one. The drink's name is never read for a size.
// 3. THE CHEAPEST LISTED ROW of the matching kind, so "the round" means the
//    same thing at every stop, and the row's own name prints beside an
//    alcohol-free or soft figure because those two choices name a kind, not a
//    product.
// 4. A FORECAST, NOTHING MORE. No payment, settlement or per-person split is
//    derived from it.

import { measureFromServingSize } from "@/lib/drinkMeasure";
import type { DrinkCategory } from "@/lib/drinks";
import { rowKey, visibleDrinkPriceUpdates, type DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { observationOrderOf } from "@/lib/priceObservationDate";
import {
  PLAN_USUAL_DRINK_MEASURE,
  type PlanUsualDrink,
} from "@/lib/planUsualDrink";
import { venueBundlePrices, venuePriceLane, venueSourcedPrice } from "@/lib/venuePriceLane";
import { venuePriceUpdatesOf } from "@/lib/venuePriceUpdates";
import type { Venue } from "@/lib/venues";

/** One listed figure, with what it is and the day it was read. */
export type RoundListedPrice = {
  priceGbp: number;
  /** ISO instant or day the source was read. */
  observedAt: string;
  /** The listed row's own drink name, printed for a kind-only choice. Null for beer and wine. */
  drinkName: string | null;
};

export type RoundLine = {
  memberId: string;
  memberName: string;
  drink: PlanUsualDrink;
  price: RoundListedPrice | null;
};

export type StopRound = {
  lines: RoundLine[];
  /** Sum of the listed figures, in pence, so no float drift creeps into the total. */
  listedTotalPence: number;
  listedCount: number;
  drinkCount: number;
};

function positiveFigure(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** The pub's listed pint, from the one price precedence, or null. */
function listedPintFor(venue: Venue): RoundListedPrice | null {
  const lane = venuePriceLane(venue, null, venueSourcedPrice(venue), venueBundlePrices(venue));
  if (!lane) return null;
  if (lane.lane === "sourced") {
    const observedAt = lane.sourcedPrice.observedAt;
    return positiveFigure(lane.cheapestPrice)
      ? { priceGbp: lane.cheapestPrice, observedAt, drinkName: null }
      : null;
  }
  if (lane.lane === "listed") {
    return positiveFigure(lane.listed.priceGbp)
      ? { priceGbp: lane.listed.priceGbp, observedAt: lane.listed.observedAt, drinkName: null }
      : null;
  }
  if (lane.lane === "baseline" && lane.standing === "listed" && lane.publisher && lane.observedOn) {
    return positiveFigure(lane.cheapestPrice)
      ? { priceGbp: lane.cheapestPrice, observedAt: lane.observedOn, drinkName: null }
      : null;
  }
  return null;
}

const MENU_CATEGORY: Record<Exclude<PlanUsualDrink, "beer">, DrinkCategory> = {
  wine: "wine",
  alcohol_free: "alcohol-free",
  soft: "soft-drink",
};

/** The cheapest listed menu row for a non-beer choice, or null. */
export function listedMenuDrinkFor(
  rows: readonly DrinkPriceUpdate[],
  drink: Exclude<PlanUsualDrink, "beer">,
): RoundListedPrice | null {
  const category = MENU_CATEGORY[drink];
  const measure = PLAN_USUAL_DRINK_MEASURE[drink];
  const newest = new Map<string, DrinkPriceUpdate>();
  for (const row of visibleDrinkPriceUpdates(rows)) {
    if (row.category !== category || !positiveFigure(row.priceGbp)) continue;
    // The serving must be STATED as the measure the choice names. Wine reads
    // 175 ml rows only; a row with no stated size is size not stated.
    if (measure !== null && measureFromServingSize(row.servingSize) !== measure) continue;
    const serving = measureFromServingSize(row.servingSize) ?? row.servingSize?.toLowerCase().replace(/\s+/g, "");
    const key = rowKey("", row.drinkName, row.category, serving);
    const current = newest.get(key);
    if (!current || observationOrderOf(row.observedAt) > observationOrderOf(current.observedAt)) newest.set(key, row);
  }
  let best: DrinkPriceUpdate | null = null;
  for (const row of newest.values()) {
    if (!best || row.priceGbp < best.priceGbp) best = row;
  }
  if (!best) return null;
  return {
    priceGbp: best.priceGbp,
    observedAt: best.observedAt,
    drinkName: measure === null ? best.drinkName.trim() || null : null,
  };
}

/** The listed figure for one choice at one pub, or null. */
function listedPriceForUsualDrink(
  venue: Venue,
  drink: PlanUsualDrink,
): RoundListedPrice | null {
  if (drink === "beer") return listedPintFor(venue);
  return listedMenuDrinkFor(venuePriceUpdatesOf(venue).drink, drink);
}

/**
 * The round at one stop. `venue` is null while its detail has not answered, or
 * when it could not be read, and then every line is "not listed": we say what
 * we can show, never a figure we did not read.
 */
export function stopRound(
  venue: Venue | null,
  members: readonly { id: string; name: string; usualDrink?: PlanUsualDrink | null }[],
): StopRound {
  const lines: RoundLine[] = [];
  for (const member of members) {
    if (!member.usualDrink) continue;
    lines.push({
      memberId: member.id,
      memberName: member.name,
      drink: member.usualDrink,
      price: venue ? listedPriceForUsualDrink(venue, member.usualDrink) : null,
    });
  }
  let listedTotalPence = 0;
  let listedCount = 0;
  for (const line of lines) {
    if (!line.price) continue;
    listedTotalPence += Math.round(line.price.priceGbp * 100);
    listedCount += 1;
  }
  return { lines, listedTotalPence, listedCount, drinkCount: lines.length };
}

/** "£23.40 for 3 of 4 drinks listed", or null when nothing is listed. */
export function stopRoundTotalLine(round: StopRound): string | null {
  if (round.drinkCount === 0 || round.listedCount === 0) return null;
  const total = `£${(round.listedTotalPence / 100).toFixed(2)}`;
  const noun = round.drinkCount === 1 ? "drink" : "drinks";
  return `${total} for ${round.listedCount} of ${round.drinkCount} ${noun} listed`;
}
