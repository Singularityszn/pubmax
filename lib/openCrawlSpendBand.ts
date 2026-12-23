import { oldestPintRead } from "@/lib/drinks";
import { isOpenCrawlShareSpendBand, type OpenCrawlShareSpendBand } from "@/lib/openCrawlShareCard";
import { planInviteSpendBandFromListedPrices } from "@/lib/shareArtifacts";
import type { VenueListedPint } from "@/lib/venueListedPint";

/** The pint price of a night: null unless every stop has one. The host's preview and the public page both read this. */
export function openCrawlSpendBand(prices: readonly (VenueListedPint | null)[]): OpenCrawlShareSpendBand | null {
  if (prices.length === 0) return null;
  const range = planInviteSpendBandFromListedPrices(prices.map((price) => price?.priceGbp));
  const observedOn = oldestPintRead(prices.map((price) => price?.publisher ? price.observedOn : null));
  const band = { ...range, observedOn, sourceKind: "listed" };
  return isOpenCrawlShareSpendBand(band) ? band : null;
}
