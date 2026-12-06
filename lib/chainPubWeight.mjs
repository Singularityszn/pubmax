// How much a chain pub's price counts when we estimate a pub with no price.
//
// A managed chain prices from one estate-wide list, so forty of its menus in a
// postcode area are one price repeated, and they pull every estimate there
// toward that chain. An estimate stands in for the independent pub next door,
// so ten chain pubs count as much as one independent. A chain pub's own
// recorded price is unchanged. Plain ESM with a `.d.mts` sidecar, so the UK
// estimate builder and the London zone index share it.

export const CHAIN_PUBS_PER_INDEPENDENT = 10;

/**
 * The weighted median price of the samples, or null for none. A sample with
 * `chain: true` weighs 1 and every other sample weighs
 * CHAIN_PUBS_PER_INDEPENDENT. Whole-number weights keep the halfway test
 * exact. With equal weights it is the plain median, the two middle values
 * averaged.
 */
export function chainWeightedMedian(samples) {
  const rows = samples
    .filter((sample) => Number.isFinite(sample?.priceGbp))
    .map((sample) => ({ price: sample.priceGbp, weight: sample.chain ? 1 : CHAIN_PUBS_PER_INDEPENDENT }))
    .sort((a, b) => a.price - b.price);
  if (rows.length === 0) return null;
  const total = rows.reduce((sum, row) => sum + row.weight, 0);
  let below = 0;
  for (let index = 0; index < rows.length - 1; index++) {
    below += rows[index].weight;
    if (below * 2 > total) return rows[index].price;
    if (below * 2 === total) return (rows[index].price + rows[index + 1].price) / 2;
  }
  return rows[rows.length - 1].price;
}
