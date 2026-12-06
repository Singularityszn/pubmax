import "server-only";

import history from "@/public/data/price_history/london.json";
import { groupPriceHistoryByVenue, parsePriceHistory } from "@/lib/priceHistory";

const historyByVenue = groupPriceHistoryByVenue(parsePriceHistory(history));

export function priceHistoryForVenue(venueId: string) {
  return historyByVenue.get(venueId) ?? [];
}
