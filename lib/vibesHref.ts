import type { Route } from "next";
import { z } from "zod";
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN, ONE_USE_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";

export const VIBES_LISTING_PREFIX = "/tonight/listing/";

export function isVibesListingId(id: string) {
  return /^[a-zA-Z0-9_-]{1,200}$/.test(id) &&
    !CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(id) && !ONE_USE_PLAN_INVITE_TOKEN_PATTERN.test(id);
}

export const vibesListingTime = z.iso.datetime({ offset: true });

/** A link may choose one occurrence. It cannot carry a reply, credential or import. */
export function safeVibesListingReturnTo(raw: string | null | undefined): Route | null {
  if (!raw?.startsWith(VIBES_LISTING_PREFIX)) return null;
  const [listingId, query, ...rest] = raw.slice(VIBES_LISTING_PREFIX.length).split("?");
  if (!listingId || !isVibesListingId(listingId) || rest.length) return null;
  if (query === undefined) return raw as Route;
  if (!/^(at|on)=[^&#]+$/.test(query)) return null;
  const params = new URLSearchParams(query);
  const at = params.get("at");
  const on = params.get("on");
  if (at && vibesListingTime.safeParse(at).success) return vibesListingHref({ listingId, startsAt: at });
  if (on && z.iso.date().safeParse(on).success) return vibesListingHref({ listingId, startsDate: on });
  return null;
}

export function vibesListingHref({ listingId, startsAt, startsDate }: {
  listingId: string;
  startsAt?: string;
  startsDate?: string;
}): Route | null {
  const path = VIBES_LISTING_PREFIX + encodeURIComponent(listingId);
  if (startsAt) return `${path}?at=${encodeURIComponent(startsAt)}` as Route;
  if (startsDate) return `${path}?on=${encodeURIComponent(startsDate)}` as Route;
  return null;
}
