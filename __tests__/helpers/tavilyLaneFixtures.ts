import { vi } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import { readVenueDrinkPrices } from "@/lib/harvest/ukPriceCrawl";
import {
  harvestPubBatch,
  type CreditBudget,
  type SnapshotPub,
  type TavilyLaneDeps,
  type TavilyLaneTarget,
} from "../../scripts/harvest/uk-prices/tavilyLane.mjs";

export const MENU = [
  "# Drinks",
  "## On draught",
  "- Camden Hells, pint £6.20",
  "- Guinness, pint £6.40",
  "## Wine",
  "- House Merlot 175ml £7.50",
  "## Soft drinks",
  "- Coca-Cola 330ml £3.20",
  "- Fever-Tree Lemonade 200ml £2.90",
].join("\n");

export const HOME = "# The Feathers\n\nWelcome. [Our drinks](/drinks) [Find us](/contact)\n\nOpen every day.";

export const UNPRICED_MENU = [
  "# Our drinks list",
  "Our bar serves a changing selection of draught beers, bottled beers, wines, spirits and soft drinks.",
  "Ask the bar team about the current selection and the price of each serving before you order.",
  "Draught beers include Guinness, Camden Hells, Peroni and locally brewed pale ales.",
  "Our wine selection includes Merlot, Pinot Grigio, Sauvignon Blanc and sparkling wines by the bottle.",
  "Alcohol-free choices include lemonade, cola, ginger beer, tonic water, fruit juices and sparkling water.",
].join("\n");

export const SITE = "https://thefeathers.co.uk/";

export const PUB: SnapshotPub = {
  osmId: "node/1",
  name: "The Feathers",
  postcode: "SE1 9AA",
  address: "12, Union Street, SE1 9AA",
  lat: 51.5,
  lng: -0.1,
  website: SITE,
};

type Page = { url: string; markdown: string };

export function fakeDeps(pages: Record<string, string>, overrides: Record<string, unknown> = {}) {
  const extract = vi.fn(async (urls: string[]) => {
    const read: Page[] = [];
    const failed: Array<{ url: string; error: string }> = [];
    for (const url of urls) {
      if (url in pages) read.push({ url, markdown: pages[url] ?? "" });
      else failed.push({ url, error: "not found" });
    }
    return { pages: read, failed, credits: 0 };
  });
  return {
    robots: vi.fn(async () => ({ allowed: true, robots: "rules-file", evidence: "" })),
    extract,
    search: vi.fn(async () => ({ results: [], credits: 1 })),
    render: null as null | ((url: string) => Promise<{ markdown: string; links: string[]; finalUrl: string }>),
    renderBudget: { take: () => true },
    readPrices: async (markdown: string) => ({ reading: readVenueDrinkPrices(markdown, "text") }),
    ...overrides,
  };
}

export const target = (pub: SnapshotPub = PUB, extra: Partial<TavilyLaneTarget> = {}): TavilyLaneTarget => ({
  pub,
  venueId: "venue-uk-n1",
  siteUrl: pub.website ?? null,
  pubsOnHost: 1,
  ...extra,
});

export async function first(targets: TavilyLaneTarget[], deps: TavilyLaneDeps, budget: CreditBudget) {
  return defined((await harvestPubBatch(targets, deps, budget))[0]);
}
