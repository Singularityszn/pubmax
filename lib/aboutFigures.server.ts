import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { loadAboutStats, type AboutStats } from "@/lib/aboutStats";
import { loadCityPintCandidatesOrNull } from "@/lib/cheapestHunt.server";
import { log } from "@/lib/log";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { loadPricedPubCount, type PricedPubCountRead } from "@/lib/pricedPubCount.server";
import { tonightCheapPintRows, type TonightCheapPintCandidate } from "@/lib/tonightCheapPints";

type AboutFigures = {
  /** Null when the price list could not be read. */
  stats: AboutStats | null;
  pricedPubs: Pick<PricedPubCountRead, "count" | "status">;
};

type AboutFiguresPack = {
  revision: string;
  stats: AboutStats;
  pricedPubs: AboutFigures["pricedPubs"];
  londonPints: TonightCheapPintCandidate[];
};

/** What the Discover build writes. An incomplete read fails the build rather than shipping a short count. */
export async function buildAboutFigures(): Promise<Omit<AboutFiguresPack, "revision">> {
  const [stats, { count, status }, candidates] = await Promise.all([
    loadAboutStats(), loadPricedPubCount(), loadCityPintCandidatesOrNull("london"),
  ]);
  if (status !== "ready" || !candidates?.length) throw new Error("about figures: a price read is incomplete");
  const londonPints = candidates.map(({ id, name, primaryBorough, cheapestPrice, observedAt }) =>
    ({ id, name, primaryBorough, cheapestPrice, observedAt }));
  return { stats, pricedPubs: { count, status }, londonPints };
}

let shipped: Promise<AboutFiguresPack | null> | null = null;

async function readPack(): Promise<AboutFiguresPack | null> {
  try {
    const raw = await fs.readFile(path.join(process.cwd(), "data", "generated", "about_figures.json"), "utf8");
    const pack = JSON.parse(raw) as AboutFiguresPack;
    if (pack.revision !== MAP_DATA_REVISION) throw new Error("prepared for another revision");
    return pack;
  } catch (error) {
    log("error", "about_figures.pack_unread", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/**
 * The figures /about prints. The deploy ships them, because counting them reads every UK price.
 * The cheapest pint keeps its moving 12-month window, so it is picked on each visit.
 */
export async function loadAboutFigures(): Promise<AboutFigures> {
  if (process.env.NODE_ENV === "production") {
    shipped ??= readPack();
    const pack = await shipped;
    if (pack) {
      const cheapestPint = tonightCheapPintRows(pack.londonPints)[0]?.priceGbp ?? null;
      return { stats: { ...pack.stats, cheapestPint }, pricedPubs: pack.pricedPubs };
    }
    shipped = null;
  }
  const [stats, pricedPubs] = await Promise.all([loadAboutStats().catch(() => null), loadPricedPubCount()]);
  return { stats, pricedPubs };
}
