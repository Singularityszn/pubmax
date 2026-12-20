/** The public product description, shared by visible About copy and site identity. */
export const SITE_PRODUCT_DESCRIPTION =
  "PUBMAXX shows listed prices for pints, coffee, tea and soft drinks. Use the London pub map for planning crawls with friends and sharing routes.";

/** The homepage and its share card keep the same derived heritage count. */
export function homeProductDescription(historicPubs: number): string {
  return `See listed prices for pints, coffee, tea and soft drinks in London. Explore ${historicPubs} historic pubs. Plan a crawl and share the route with your mates.`;
}
