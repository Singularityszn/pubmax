/** Spooners publishes the outlet's complete menu. A later single-brand price
 * updates that beer without retiring the other drinks in the same reading. */
export function isBranchBeerMenu(url: string | null): boolean {
  return !!url && /^https:\/\/chneau\.github\.io\/spooners\/\?venue=[1-9]\d*$/.test(url);
}

/** These directories only cover Wetherspoon pubs. Match the exact source page. */
export function isWetherspoonPricePage(url: string | null): boolean {
  return isBranchBeerMenu(url) || url === "https://spoons.jackburgess.co.uk/";
}
