import { curatedCrawlById, curatedCrawlMapHref } from "@/lib/curatedCrawls";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

const routes = [
  "riverside-heritage", "leicester-mocktail-crawl", "fleet-street-writers", "soho-food-crawl",
  "bloomsbury-literary", "bankside-riverside", "borough-market-crawl", "camden-market-crawl",
  "westminster-civic", "barbican-coding-pint",
];

/** Use only stamp IDs the viewer can already read. A second visit is still one place. */
export function passportTrails(visited: readonly string[]) {
  const stamps = new Set(visited);
  return routes.flatMap(id => {
    const route = curatedCrawlById(id);
    if (!route?.venueIds.length || route.venueIds.some(isVerifiedClosedVenue)) return [];
    const stops = [...new Set(route.venueIds)];
    const remaining = stops.filter(venueId => !stamps.has(venueId));
    return [{
      id, name: route.name, mapHref: curatedCrawlMapHref(route),
      total: stops.length, earned: stops.length - remaining.length, next: remaining[0] ?? null,
      stops: stops.map(venueId => ({ venueId, visited: stamps.has(venueId) })),
    }];
  }).sort((a, b) => {
    const tier = (item: typeof a) => item.earned === item.total ? 1 : item.earned ? 2 : 0;
    return tier(b) - tier(a) || b.earned / b.total - a.earned / a.total;
  });
}
