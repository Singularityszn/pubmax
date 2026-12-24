import type { Route } from "next";

/**
 * Venue ids reach a storage-adjacent CHECK and a deep link, so the shape is
 * narrow on purpose: no slashes, nothing that needs escaping to be a URL
 * segment. Same alphabet the pub wall admits, for the same reason.
 */
const MESSAGE_VENUE_ID_MAX = 64;
const VENUE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export function isMessageVenueId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MESSAGE_VENUE_ID_MAX &&
    VENUE_ID.test(value) &&
    !value.includes("..")
  );
}

/** The view of /messages that shows your friend code and your mates. */
export const ADD_FRIENDS_HREF = "/messages?view=friends" as Route;

/** The view of /messages that sends one pub to chosen mates, as a message from you. */
export function sendPubHref(venueId: string): Route {
  return `/messages?send=${encodeURIComponent(venueId)}` as Route;
}

/** One of those views again after a sign-in or a handle claim. It never sends anything by itself. */
export function safeMessagesViewReturnTo(raw: string | null | undefined): Route | null {
  if (raw === ADD_FRIENDS_HREF) return ADD_FRIENDS_HREF;
  const query = /^\/messages\?([^#\\]*)$/.exec(raw ?? "")?.[1];
  if (query === undefined) return null;
  const params = new URLSearchParams(query);
  const venueId = params.get("send");
  return [...params.keys()].length === 1 && isMessageVenueId(venueId) ? sendPubHref(venueId) : null;
}
