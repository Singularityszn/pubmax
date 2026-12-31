// A London restaurant has a detail sheet, never a pub price or a map price.
export const RESTAURANT_ID = /^venue-osm-[nwr][1-9]\d{0,14}$/;
export const UK_PRICE_BUNDLE_DRINK_LABEL_MAX = 80;

export function bundleLabelLimit(row) {
  // The original producer and vintage distinguish some otherwise identical wines.
  return row?.menuOnly === true && RESTAURANT_ID.test(row.venueId) ? 120 : UK_PRICE_BUNDLE_DRINK_LABEL_MAX;
}

function plain(value, max) {
  return typeof value === "string" && value.length > 0 && value.length <= max &&
    value.trim() === value && !/\p{Cc}/u.test(value);
}

export function validRestaurantListing(row, publisher) {
  return typeof row.venueId === "string" && RESTAURANT_ID.test(row.venueId) &&
    row.menuOnly === true && row.lane === "site-harvest" && row.standing === "listed" &&
    typeof row.sourceUrl === "string" && row.sourceUrl.startsWith("https://") && !!publisher && row.publisher === publisher &&
    row.priceColumn === undefined && row.drinkSubtype === undefined && row.printedStyle === undefined &&
    plain(row.name, 140) && plain(row.drinkLabel, bundleLabelLimit(row)) &&
    plain(row.servingSize, 40) && plain(row.restaurantSection, 80) &&
    (row.restaurantTerms === undefined || plain(row.restaurantTerms, 200)) &&
    typeof row.observedAt === "string" && Number.isFinite(Date.parse(row.observedAt));
}
