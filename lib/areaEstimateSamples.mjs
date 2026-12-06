export const CHEAPEST_PINT_PUBLISHER = "Cheapest Pint";

/**
 * Whether a recorded price may sample an estimate for other pubs. Cheapest Pint
 * lists each pub's cheapest pint, mostly at one chain, so it prices only its own pub.
 */
export function setsAreaEstimates(publisher) {
  return publisher !== CHEAPEST_PINT_PUBLISHER;
}
