// Leaf GBP formatter — no imports, so a browser bundle that only needs the
// price string never pulls the venue index in behind it.

export type PriceCurrency = "GBP" | "EUR";

const CURRENCY_SYMBOL: Readonly<Record<PriceCurrency, string>> = { GBP: "£", EUR: "€" };

export function currencySymbol(currency: PriceCurrency = "GBP"): string {
  return CURRENCY_SYMBOL[currency];
}

/** The currency a venue's prices use. Irish base venues are EUR; others GBP. */
export function currencyForVenueId(venueId: string): PriceCurrency {
  return venueId.startsWith("venue-ie-") ? "EUR" : "GBP";
}

/** Money formatter for prices, e.g. 5.4 → "£5.40" or "€5.40". */
export function formatMoney(value: number, currency: PriceCurrency = "GBP"): string {
  return `${currencySymbol(currency)}${value.toFixed(2)}`;
}

/** GBP formatter for prices, e.g. 5.4 → "£5.40". */
export function formatGbp(value: number): string {
  return formatMoney(value, "GBP");
}

/** Whole pence as money in the chosen currency, e.g. 3100 → "£31.00". */
export function formatMoneyPence(pence: number, currency: PriceCurrency = "GBP"): string {
  return formatMoney(pence / 100, currency);
}

/** Whole pence as pounds and pence, e.g. 3100 → "£31.00". */
export function formatPence(pence: number): string {
  return formatGbp(pence / 100);
}

/** Part of a pint price as people say it, e.g. 0.55 → "55p" and 1.2 → "£1.20". */
export function formatPintMoney(gbp: number): string {
  const pence = Math.round(gbp * 100);
  return pence < 100 ? `${pence}p` : formatPence(pence);
}

/**
 * The pin's price tag text, or null when this pub has no figure it is allowed
 * to say out loud.
 *
 * Always pounds and pence ("£6.00", "£5.40"), the one money format the app
 * prints everywhere (owner decision 13 Dec 2026).
 *
 * Null for anything that is not a real, positive figure - a missing price is
 * NEVER a placeholder on this map ("£?" is a worse answer than silence).
 */
export function formatPinPriceLabel(
  price: number | null | undefined,
  currency: PriceCurrency = "GBP",
): string | null {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0)
    return null;
  const pence = Math.round(price * 100);
  if (pence <= 0) return null;
  return formatMoneyPence(pence, currency);
}

/**
 * A price that may join a sum, a cheapest pick, a £ limit or a £ share text.
 * An Irish venue's figure is in euros and has no honest place there: null.
 */
export function poundFigureFor(venueId: string | null | undefined, price: number | null): number | null {
  return typeof venueId === "string" && currencyForVenueId(venueId) === "EUR" ? null : price;
}
