import { DUTY_CENSUS_RISES_AT, DUTY_CENSUS_STARTS_AT, isPublicCensusPrice } from "@/lib/dutyCensus";
import { drinkAgreementKey } from "@/lib/pintDropAgreement";
import type { PintDrop } from "@/lib/pintDropShared";
import { comparisonDrinkKey } from "@/lib/priceHistory";
import { isDatedPriceLog } from "@/lib/pintDropPrice";
import { reportedServing } from "@/lib/thenVsNow";

export type DutyComparisonDrop = Pick<PintDrop,
  "id" | "venueId" | "drink" | "measure" | "measureLabel" | "priceGbp" | "createdAt" |
  "era" | "provenance" | "visibility" | "status"
>;

type LoggedPrice = { id: string; priceGbp: number; createdAt: string };
export type DutyPricePair = {
  venueId: string;
  drink: string;
  serving: string;
  before: LoggedPrice;
  after: LoggedPrice;
  deltaPence: number;
};

const START = Date.parse(DUTY_CENSUS_STARTS_AT);
const RISE = Date.parse(DUTY_CENSUS_RISES_AT);
type Candidate = { log: LoggedPrice; at: number; disputed: boolean };
type Pair = Pick<DutyPricePair, "venueId" | "drink" | "serving"> & { before?: Candidate; after?: Candidate };

export function matchDutyPrices(drops: readonly DutyComparisonDrop[], now: number): DutyPricePair[] {
  if (now < RISE) return [];
  const groups = new Map<string, Pair>();
  for (const drop of drops) {
    const at = Date.parse(drop.createdAt);
    if (!(at >= START && at <= now) || !drop.id || !drop.venueId) continue;
    if (!isPublicCensusPrice(drop) || !isDatedPriceLog(drop)) continue;
    const drink = drinkAgreementKey(drop);
    const serving = reportedServing(drop);
    if (!drink || !comparisonDrinkKey(drink) || !serving) continue;

    const key = JSON.stringify([drop.venueId, drink, drop.measure === "other", serving.toLowerCase()]);
    const pair: Pair = groups.get(key) ?? { venueId: drop.venueId, drink: drop.drink.trim(), serving };
    const side = at < RISE ? "before" : "after";
    const current = pair[side];
    const log = { id: drop.id, createdAt: drop.createdAt, priceGbp: drop.priceGbp };
    if (!current || (side === "before" ? at > current.at : at < current.at)) {
      pair[side] = { log, at, disputed: false };
    } else if (at === current.at) {
      if (log.priceGbp !== current.log.priceGbp) current.disputed = true;
      if (log.id < current.log.id) current.log = log;
    }
    groups.set(key, pair);
  }

  return [...groups.values()].flatMap(({ before, after, ...item }) => {
    if (!before || !after || before.disputed || after.disputed) return [];
    const deltaPence = Math.round(after.log.priceGbp * 100) - Math.round(before.log.priceGbp * 100);
    return [{ ...item, before: before.log, after: after.log, deltaPence }];
  });
}
