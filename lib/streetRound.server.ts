import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import type { Route } from "next";

import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { drinkBrandPlaceRoute, type DrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { isValidLngLat } from "@/lib/walkRoute";

export const STREET_ROUND_PLACES = [
  { borough: "islington", street: "Upper Street", ids: ["venue-cee7f9", "venue-qky1h5"] },
  { borough: "camden", street: "Tottenham Court Road", ids: ["venue-fxo0mh", "venue-hx81tb"] },
  { borough: "lambeth", street: "Clapham Common South Side", ids: ["venue-yhodj6", "venue-11e0hkh"] },
] as const;
export const STREET_ROUND_ORDER = { category: "beer", drinkLabel: "Guinness", serving: "pint", quantity: 4 } as const;

type RoundPub = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  pricePence: number;
  totalPence: number;
  date: string;
};

export type StreetRound = {
  street: string;
  quantity: number;
  drinkLabel: string;
  venues: [RoundPub, RoundPub];
  differencePence: number;
};

function currentPub(pub: RoundPub, id: string) {
  return pub?.id === id && !isVerifiedClosedVenue(id) && typeof pub.name === "string" && pub.name.trim()
    && isValidLngLat([pub.longitude, pub.latitude]) && pintObservationTime(pub.date) !== null
    && Number.isSafeInteger(pub.pricePence) && pub.pricePence > 0
    && pub.totalPence === pub.pricePence * STREET_ROUND_ORDER.quantity;
}

type Guide = Pick<DrinkBrandPlaceLanding, "kind" | "placeSlug" | "brandSlug">;

export function streetRoundPath(landing: Guide): Route {
  return `${drinkBrandPlaceRoute(landing)}#street-round` as Route;
}

export async function streetRoundFor(landing: Guide): Promise<StreetRound | null> {
  if (landing.kind !== "borough" || landing.brandSlug !== "guinness") return null;
  const pair = STREET_ROUND_PLACES.find(({ borough }) => borough === landing.placeSlug);
  if (!pair) return null;
  try {
    const raw = await fs.readFile(path.join(process.cwd(), "data", "generated", "street_rounds.json"), "utf8");
    const pack = JSON.parse(raw) as { revision: string; rounds: Record<string, StreetRound> };
    if (pack.revision !== MAP_DATA_REVISION) return null;
    const round = pack.rounds[pair.borough];
    if (round?.street !== pair.street || round.quantity !== STREET_ROUND_ORDER.quantity
      || round.drinkLabel !== STREET_ROUND_ORDER.drinkLabel || round.venues?.length !== 2) return null;
    const [a, b] = round.venues;
    return currentPub(a, pair.ids[0]) && currentPub(b, pair.ids[1])
      && round.differencePence === Math.abs(a.totalPence - b.totalPence) ? round : null;
  } catch {
    // A local dev server can start before the Discover build.
    return null;
  }
}
