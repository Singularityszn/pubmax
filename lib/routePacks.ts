import { curatedCrawls } from "@/lib/curatedCrawls";

// Named route packs — thematic groupings of curated crawls for the /crawls
// page. Packs may share crawl ids; membership is by curated crawl `id` only
// (never invents venues). Packs that cannot be fully filled from today's
// curated set still ship with the best available crawlIds so the UI stays
// honest rather than fabricating routes.

export type RoutePack = {
  id: string;
  title: string;
  blurb: string;
  /** Curated crawl ids from lib/curatedCrawls — may overlap across packs. */
  crawlIds: string[];
};

const CURATED_IDS = new Set(curatedCrawls.map((c) => c.id));

function pack(
  id: string,
  title: string,
  blurb: string,
  crawlIds: string[],
): RoutePack {
  // Drop unknown ids so a renamed curated crawl never 404s a pack link.
  return { id, title, blurb, crawlIds: crawlIds.filter((cid) => CURATED_IDS.has(cid)) };
}

export const routePacks: RoutePack[] = [
  pack(
    "old-london",
    "Old London",
    "Old Soho pubs, riverside wharves and the South Bank.",
    ["victorian-soho", "riverside-heritage", "bankside-riverside", "westminster-civic"],
  ),
  pack(
    "thames",
    "Thames-side",
    "Riverside pubs from Bankside to Limehouse.",
    ["riverside-heritage", "bankside-riverside"],
  ),
  pack(
    "writers",
    "Writers & Fleet Street",
    "Fleet Street's old newspaper pubs, and the writers' locals in Bloomsbury.",
    ["fleet-street-writers", "bloomsbury-literary"],
  ),
  pack(
    "music-theatre",
    "Music & theatre",
    "Camden, Borough Market and Leicester Square, for before or after a show.",
    ["camden-market-crawl", "borough-market-crawl", "leicester-mocktail-crawl"],
  ),
  pack(
    "markets-late-trains",
    "Markets & late trains",
    "Short, busy crawls near a station, so you can still make the last train.",
    ["borough-market-crawl", "camden-market-crawl", "victorian-soho", "leicester-mocktail-crawl"],
  ),
  pack(
    "coding-pint",
    "Coding pint",
    "After-work pubs in the City, from Leadenhall to Liverpool Street.",
    ["pint-park-view", "barbican-coding-pint"],
  ),
  pack(
    "cheap-chaos",
    "Cheap chaos",
    "Loud, cheaper crawls around Borough, Camden and Soho.",
    ["borough-market-crawl", "camden-market-crawl", "victorian-soho"],
  ),
  pack(
    "late-train",
    "Late train",
    "Short central crawls near the big stations.",
    ["victorian-soho", "leicester-mocktail-crawl", "soho-food-crawl"],
  ),
  pack(
    "quiet-table",
    "Quiet table",
    "Quieter nights: dinner in Soho, an alcohol-free round, or a rooftop garden.",
    ["soho-food-crawl", "leicester-mocktail-crawl", "pint-park-view"],
  ),
  pack(
    "civic-west",
    "Civic west",
    "Westminster, Leicester Square and Fleet Street.",
    ["westminster-civic", "leicester-mocktail-crawl", "fleet-street-writers"],
  ),
  pack(
    "southwark-tide",
    "Southwark tide",
    "Borough Market, along the South Bank, then east to Wapping.",
    ["borough-market-crawl", "bankside-riverside", "riverside-heritage"],
  ),
];

/** Look up a pack by id, or undefined when unknown. */
export function getRoutePack(id: string): RoutePack | undefined {
  return routePacks.find((p) => p.id === id);
}
