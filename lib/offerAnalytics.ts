import { trackEvent } from "@/lib/analytics";

import type { OFFER_ACTIONS, OfferType } from "@/lib/offerSignals";

export function trackOffer(offerType: OfferType, offerAction: (typeof OFFER_ACTIONS)[number]) {
  if (process.env.NEXT_PUBLIC_OFFER_ANALYTICS === "1") {
    trackEvent("offer_interaction", { offerType, offerAction });
  }
}
