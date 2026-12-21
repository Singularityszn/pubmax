import { curatedCrawls, type CuratedCrawl } from "@/lib/curatedCrawls";
import { getRoutePack } from "@/lib/routePacks";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

const MIN_OPEN_STOPS = 2;

/** The hand-written walks with their closed pubs left out. A walk with too few open pubs is no walk. */
export function openWalks(crawls: readonly CuratedCrawl[]): CuratedCrawl[] {
  return crawls
    .map((crawl) => ({ ...crawl, venueIds: crawl.venueIds.filter((id) => !isVerifiedClosedVenue(id)) }))
    .filter((crawl) => crawl.walk !== undefined || crawl.venueIds.length >= MIN_OPEN_STOPS);
}

export type DiscoverWalks = Partial<Record<"goldenDays" | "codingPint" | "cheapCrawl", CuratedCrawl>>;

/** The walks behind the Discover cards. A card with no open walk is not there. */
export function discoverWalks(): DiscoverWalks {
  const open = new Map(openWalks(curatedCrawls).map((crawl) => [crawl.id, crawl]));
  return {
    goldenDays: open.get("victorian-soho"),
    codingPint: open.get("barbican-coding-pint"),
    cheapCrawl: getRoutePack("cheap-chaos")?.crawlIds.map((id) => open.get(id)).find((crawl) => crawl !== undefined),
  };
}
