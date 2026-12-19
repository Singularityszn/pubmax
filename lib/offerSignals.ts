export const OFFER_TYPES = ["timed", "weekly", "community", "discover"] as const;
export const OFFER_ACTIONS = ["visible", "map", "source", "calendar"] as const;
export type OfferType = (typeof OFFER_TYPES)[number];
