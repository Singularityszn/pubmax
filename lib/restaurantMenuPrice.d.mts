export const RESTAURANT_ID: RegExp;
export const UK_PRICE_BUNDLE_DRINK_LABEL_MAX: 80;
export function bundleLabelLimit(row: { venueId?: unknown; menuOnly?: unknown }): number;
export function validRestaurantListing(row: Record<string, unknown>, publisher?: string): boolean;
