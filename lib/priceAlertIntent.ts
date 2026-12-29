import type { Route } from "next";

import { LONDON_NIGHT_AREA_SLUGS } from "@/lib/nightAreaSlugs";

const PRICE_ALERT_RETURN_PARAM = "priceAlert";
const PRICE_ALERT_AREA_PARAM = "priceAlertArea";
const SAFE_VENUE_ID = /^[\w:-]{1,200}$/;

function londonAreaSlug(value: string | null | undefined): string | null {
  return (LONDON_NIGHT_AREA_SLUGS as readonly string[]).includes(value ?? "") ? value! : null;
}

export type PriceAlertReturnIntent = {
  area: string | null;
  search: string;
};

/** Build a map return that keeps the chosen London area, with or without a selected pub. */
export function priceAlertSignInReturnTo(venueId: string | null, areaSlug: string): Route | null {
  const area = londonAreaSlug(areaSlug);
  if ((venueId !== null && !SAFE_VENUE_ID.test(venueId)) || !area) return null;
  const params = new URLSearchParams({
    ...(venueId && { sel: venueId }),
    [PRICE_ALERT_RETURN_PARAM]: "1",
    [PRICE_ALERT_AREA_PARAM]: area,
  });
  return `/map?${params.toString()}` as Route;
}

/** Keep a fully validated alert return through the optional new-account claim. */
export function safePriceAlertReturnTo(raw: string | null | undefined): Route | null {
  const address = /^\/map\?([^#\\]*)$/.exec(raw ?? "");
  if (!address) return null;
  const params = new URLSearchParams(address[1]);
  const venueId = params.get("sel");
  const areaSlug = params.get(PRICE_ALERT_AREA_PARAM);
  if (
    params.size !== (venueId === null ? 2 : 3) ||
    params.get(PRICE_ALERT_RETURN_PARAM) !== "1" ||
    !areaSlug
  ) return null;
  return priceAlertSignInReturnTo(venueId, areaSlug);
}

/** An alert return without a pub belongs to the Deals panel. */
export function mapAlertReturnArea(path: string): string | null {
  const safe = safePriceAlertReturnTo(path);
  if (!safe) return null;
  const params = new URLSearchParams(safe.split("?")[1]);
  return params.has("sel") ? null : params.get(PRICE_ALERT_AREA_PARAM);
}

/** Consume an alert return only for the exact selected pub and a London map. */
export function consumePriceAlertReturnIntent(
  search: string,
  venueId: string,
  cityId: string,
): PriceAlertReturnIntent | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (
    cityId !== "london" ||
    !SAFE_VENUE_ID.test(venueId) ||
    params.getAll("sel").length !== 1 ||
    params.get("sel") !== venueId ||
    params.getAll(PRICE_ALERT_RETURN_PARAM).length !== 1 ||
    params.get(PRICE_ALERT_RETURN_PARAM) !== "1"
  ) {
    return null;
  }

  const requestedAreas = params.getAll(PRICE_ALERT_AREA_PARAM);
  const area = requestedAreas.length === 1 ? londonAreaSlug(requestedAreas[0]) : null;
  params.delete(PRICE_ALERT_RETURN_PARAM);
  params.delete(PRICE_ALERT_AREA_PARAM);

  return {
    area,
    search: params.toString(),
  };
}
