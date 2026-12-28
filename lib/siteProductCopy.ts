/** The public product description, shared by visible About copy and site identity. */
export const SITE_PRODUCT_DESCRIPTION =
  "PUBMAXX shows listed prices for pints, coffee, tea and soft drinks in pubs across the UK. Use the pub map for planning crawls with friends and sharing routes.";

/** The homepage and its share card keep the same derived heritage count. */
export function homeProductDescription(historicPubs: number): string {
  return `Compare listed prices for pints, coffee, tea and soft drinks in pubs across the UK. Explore ${historicPubs} historic pubs. Plan a crawl and share it with your mates.`;
}
