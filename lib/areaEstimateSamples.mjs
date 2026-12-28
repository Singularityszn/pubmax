export const CHEAPEST_PINT_PUBLISHER = "Cheapest Pint";

// This announcement says the guest ale will be replaced. Keep its dated pint at
// the pub, but do not let that temporary price set estimates for other pubs.
const guestAleNotice = "https://www.thebarleymowbuilth.co.uk/whats-on/happy-monday-everyone";

/** Cheapest Pint lists only the cheapest drink, mostly at one chain. */
export function setsAreaEstimates(publisher, sourceUrl) {
  return publisher !== CHEAPEST_PINT_PUBLISHER && sourceUrl !== guestAleNotice;
}
