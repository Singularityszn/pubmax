"use client";

import CommunityPriceReport from "@/components/map/CommunityPriceReport";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";
import { drinkLensPriceNoun } from "@/lib/mapExperienceLens";
import { loggedPricesSentence } from "@/lib/pintDropAgreement";

/** What a drinker logged here, below the price of the pub. */
export default function LoggedPriceNote({ price, communityPrices, venueName }: {
  price: CommunityPrice; communityPrices: CommunityPricesState; venueName: string;
}) {
  return (
    <>
      <small>
        {loggedPricesSentence([price.priceGbp], price.drinkCategory === "beer" ? undefined : drinkLensPriceNoun(price.drinkCategory))}
      </small>
      <CommunityPriceReport price={price} communityPrices={communityPrices} venueName={venueName} />
    </>
  );
}
