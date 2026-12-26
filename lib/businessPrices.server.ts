import "server-only";

import { correctionPrice, drinkField, type BusinessPrices, type SentPrice } from "@/lib/businessPrices";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { isDemoDrinkProvenance } from "@/lib/drinks";
import { operatorProposalsStore } from "@/lib/operatorProposalsStore";
import { pintDisplayName } from "@/lib/pubPintRows";
import { approvedPrices, withPubSentDrinks } from "@/lib/pubSentPrices.server";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { venueMenuForInspector } from "@/lib/venueMenu";

/** The drinks guests see at this pub, and the prices it has sent. THROWS when either cannot be read. */
export async function readBusinessPrices(venueId: string): Promise<BusinessPrices> {
  const [detail, proposals] = await Promise.all([
    isNationalBaseVenueId(venueId) ? null : lookupVenueDetail(venueId),
    operatorProposalsStore().listCorrectionsForVenue(venueId),
  ]);
  if (detail?.status === "unavailable") throw new Error("venue detail unavailable");

  const drinks = new Map<string, number>();
  if (!detail) {
    const prices = await readHarvestOverlayPrices(venueId, approvedPrices(proposals));
    if (prices.listedPriceStatus === "unavailable") throw new Error("menu unavailable");
    for (const drink of prices.drinkMenu ?? []) {
      const field = drinkField(pintDisplayName(drink.name), drink.servingSize);
      if (!drinks.has(field)) drinks.set(field, drink.priceGbp);
    }
  } else if (detail.status === "found") {
    const updates = await curatedVenuePriceUpdatesFor(detail.venue);
    if (!updates) throw new Error("menu updates unavailable");
    const menu = withPubSentDrinks(detail.venue, approvedPrices(proposals), updates.drink);
    for (const drink of venueMenuForInspector(detail.venue, menu)) {
      const field = drinkField(pintDisplayName(drink.name), drink.servingSize);
      if (!isDemoDrinkProvenance(drink.provenance) && !drinks.has(field)) drinks.set(field, drink.priceGbp);
    }
  }
  const sent = new Map<string, SentPrice>();
  for (const { payload, status } of proposals) {
    const price = correctionPrice(payload, venueId);
    if (price !== null && !sent.has(payload.field!)) sent.set(payload.field!, { field: payload.field!, price, status });
  }
  return { drinks: [...drinks].map(([field, price]) => ({ field, price })), sent: [...sent.values()] };
}
