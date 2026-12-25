import { trackEvent } from "@/lib/analytics";
import { removeHeldPrice } from "@/lib/heldPrice";

/** The saved price is up, so it leaves this phone. It counts once, whichever tab or read hears of it first. */
export function heldPricePosted(id: string): void {
  if (removeHeldPrice(id)) trackEvent("pub_price_posted_after_sign_in");
}
