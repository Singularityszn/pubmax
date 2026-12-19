export const OFFER_TYPES = ["timed", "weekly", "community", "discover"] as const;
export const OFFER_ACTIONS = ["visible", "map", "source", "calendar"] as const;
export type OfferType = (typeof OFFER_TYPES)[number];

// A dated deal key contains its title. Only the format can leave this function.
export function offerLinkType(search: string, venueId: string): "timed" | "weekly" | undefined {
  const query = new URLSearchParams(search);
  if (!venueId || query.getAll("sel").length !== 1 || query.get("sel") !== venueId) return;
  const keys = query.getAll("offer");
  if (keys.length !== 1) return;
  const key = keys[0]!;
  if (/^\d{13}-\d{13}(?:-.+)?$/.test(key)) return "timed";
  if (/^\d{4}-\d{2}-\d{2}:.+$/.test(key)) return "weekly";
}
