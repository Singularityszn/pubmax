import type { Metadata } from "next";
import { getCity, type CityId } from "@/lib/cities";
import { cityAwareMapPath, cityMapShareUrl } from "@/lib/cityMapHref";
import { curatedCrawlsForCityAsync, storyBandsForCityAsync } from "@/lib/cityStoryCatalog.async";
import { MAP_TITLE } from "@/lib/mapDisplayName";
import { pintShareCardVenue, pintShareMetadata } from "@/lib/pintShare";

type MapStory =
  | { kind: "crawl"; title: string; venueCount: number; stopCount: number }
  | { kind: "band"; title: string; copy: string }
  | { kind: "city"; title: null };

export async function mapStory(city: CityId, crawlId?: string, bandId?: string): Promise<MapStory> {
  if (crawlId) {
    const crawl = (await curatedCrawlsForCityAsync(city)).find(({ id }) => id === crawlId);
    if (crawl) {
      const venueCount = crawl.venueIds.length;
      return { kind: "crawl", title: crawl.name, venueCount, stopCount: crawl.walk?.stops.length ?? venueCount };
    }
  }
  if (bandId) {
    const band = (await storyBandsForCityAsync(city)).find(({ id }) => id === bandId);
    if (band) return { kind: "band", title: band.title, copy: band.copy };
  }
  return { kind: "city", title: null };
}

export function mapSearchParams(search: Record<string, string | string[] | undefined> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  return params;
}

function bandBlurb(copy: string) {
  const blurb = copy.trim().replace(/\s+/g, " ");
  if (blurb.length <= 200) return blurb;
  const cut = blurb.slice(0, 199);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > 80 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[.,;:\s]+$/u, "")}…`;
}

const home = {
  title: MAP_TITLE,
  description: "Find the cheapest drink in the UK and Ireland on the PUBMAXX pub map. Compare prices for pints, wine, cocktails, coffee and soft drinks, and plan a crawl.",
  alt: "PUBMAXX pub map of the UK and Ireland with drink prices",
};

function mapCopy(city: CityId, story: MapStory, pubs: string | null) {
  const { displayName, tagline } = getCity(city);
  const title = story.kind === "city" ? `${displayName} pub map` : `${story.title} · ${displayName}`;
  const alt = `${title} · PUBMAXX`;
  switch (story.kind) {
    case "crawl": {
      const stops = pubs?.split(",").filter((id) => id.trim()).length || story.stopCount;
      const label = stops ? `${stops}-stop crawl: ${story.title}` : `${story.title} crawl`;
      return { title, alt, description: `${label} in ${displayName}. Open it on PUBMAXX.` };
    }
    case "band":
      return { title, alt, description: bandBlurb(story.copy) };
    case "city":
      return { title, alt, description: `${tagline}. See pubs in ${displayName}, plan a crawl and share it with your friends.` };
  }
}

function metadata(city: CityId, { title, description, alt }: typeof home, query: URLSearchParams, showImage: boolean): Metadata {
  const url = cityAwareMapPath(city, query);
  const image = `/api/city-map-card?${new URLSearchParams({ city, ...Object.fromEntries(query) })}`;
  return {
    title, description,
    alternates: { canonical: cityMapShareUrl(city) },
    openGraph: { title, description, type: "website", url, ...(showImage ? { images: [{ url: image, width: 1200, height: 630, alt }] } : {}) },
    twitter: { card: "summary_large_image", title, description, ...(showImage ? { images: [image] } : {}) },
  };
}

export const londonMapMetadata = metadata("london", home, new URLSearchParams(), true);

// /map has its own title and always shows an image, even for an unknown story.
export async function cityMapMetadata(page: "map" | CityId, params: URLSearchParams): Promise<Metadata> {
  const city = page === "map" ? "london" : page;
  const pintVenue = pintShareCardVenue(params.get("card"), params.get("sel"));
  if (pintVenue) return { ...pintShareMetadata(pintVenue), alternates: { canonical: cityMapShareUrl(city) } };

  const rawBand = params.get("band");
  const rawCrawl = params.get("crawl");
  const band = rawBand?.trim().toLowerCase();
  const crawl = rawCrawl?.trim().toLowerCase();
  const query = new URLSearchParams();
  if (band) query.set("band", band);
  if (crawl) query.set("crawl", crawl);
  const story = await mapStory(city, crawl, band);
  const copy = page === "map" && story.kind === "city" ? home : mapCopy(city, story, params.get("pubs"));
  return metadata(city, copy, query, page === "map" || Boolean(rawBand || rawCrawl));
}
