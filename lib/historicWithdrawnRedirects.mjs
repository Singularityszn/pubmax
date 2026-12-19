// Historic pages withdrawn because no confirmed fact is left. Each one sends the
// visitor to the pub's venue page with a temporary redirect, so a record that
// publishes again is not stuck behind a cached redirect. scripts/validate-data.mjs
// fails while a slug here is also a published historic record.
export const WITHDRAWN_HISTORIC_PAGES = Object.freeze([
  { slug: "cock-tavern-theatre", venueId: "venue-1451bh7" },
  { slug: "greene-man", venueId: "venue-6o2vbn" },
  { slug: "the-bulls-head", venueId: "venue-16twk4e" },
]);

export function withdrawnHistoricRedirects() {
  return WITHDRAWN_HISTORIC_PAGES.map(({ slug, venueId }) => ({
    source: `/historic/${slug}`,
    destination: `/pubs/${venueId}`,
    permanent: false,
  }));
}
