import CommunityPriceReport from "@/components/map/CommunityPriceReport";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { PriceCurrency } from "@/lib/formatGbp";
import { drinkLensPriceNoun } from "@/lib/mapExperienceLens";
import { loggedPricesSentence } from "@/lib/pintDropAgreement";

/** What a drinker logged here, below the price of the pub. */
export default function LoggedPriceNote({ price, communityPrices, venueName, currency = "GBP" }: {
  price: CommunityPrice; communityPrices: CommunityPricesState; venueName: string; currency?: PriceCurrency;
}) {
  return (
    <>
      <small>
        {loggedPricesSentence([price.priceGbp], price.drinkCategory === "beer" ? undefined : drinkLensPriceNoun(price.drinkCategory), currency)}
      </small>
      <CommunityPriceReport price={price} communityPrices={communityPrices} venueName={venueName} />
    </>
  );
}
