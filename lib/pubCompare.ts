import type { BeenVenue, PassportVenue } from "@/lib/profilePassport";

/** The latest dated pub a mate shares that is not on your Been list, or null. */
export function matesPick(onlyThem: readonly PassportVenue[], shared: readonly BeenVenue[]): BeenVenue | null {
  const fresh = new Set(onlyThem.map((venue) => venue.venueId));
  return shared
    .filter((venue) => venue.lastDate && fresh.has(venue.venueId))
    .reduce<BeenVenue | null>((latest, venue) => (!latest || venue.lastDate > latest.lastDate ? venue : latest), null);
}

/** Where to meet: a favourite of you both, then your best shared pub, then the mate's pick. `both` is in your order. */
export function meetingPub(
  both: readonly PassportVenue[],
  topFive: readonly PassportVenue[],
  pick: PassportVenue | null,
): PassportVenue | null {
  const favourites = new Set(topFive.map((venue) => venue.venueId));
  return both.find((venue) => favourites.has(venue.venueId)) ?? topFive[0] ?? both[0] ?? pick;
}
