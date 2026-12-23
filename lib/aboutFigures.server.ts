import "server-only";

import { loadAboutStats, type AboutStats } from "@/lib/aboutStats";
import { readBuildPack } from "@/lib/buildPack.server";
import { loadCityPintCandidatesOrNull } from "@/lib/cheapestHunt.server";
import { loadHomeCardFigures, type HomeCardFigures } from "@/lib/homeCardFigures.server";
import { tonightCheapPintRows, type TonightCheapPintCandidate } from "@/lib/tonightCheapPints";

type AboutFigures = {
  /** Null when the price list could not be read. */
  stats: AboutStats | null;
  /** The totals the landing page and the share card print. Null when a read failed. */
  totals: HomeCardFigures | null;
};

type AboutPack = { stats: AboutStats; totals: HomeCardFigures; londonPints: TonightCheapPintCandidate[] };

/** What the Discover build ships. An incomplete read fails the build rather than shipping a short count. */
export async function buildAboutPack(): Promise<AboutPack> {
  const [stats, totals, candidates] = await Promise.all([
    loadAboutStats(), loadHomeCardFigures(), loadCityPintCandidatesOrNull("london"),
  ]);
  if (!totals || !candidates?.length) throw new Error("about figures: a price read is incomplete");
  return { stats, totals, londonPints: candidates };
}

let shipped: Promise<AboutPack | null> | undefined;

/**
 * The figures /about prints. The deploy ships them, because counting them reads every UK price.
 * The cheapest pint keeps its moving 12-month window, so it is picked on each visit.
 */
export async function loadAboutFigures(): Promise<AboutFigures> {
  const pack = await (shipped ??= readBuildPack<AboutPack>("about_figures"));
  if (pack) {
    const cheapestPint = tonightCheapPintRows(pack.londonPints)[0]?.priceGbp ?? null;
    return { stats: { ...pack.stats, cheapestPint }, totals: pack.totals };
  }
  const [stats, totals] = await Promise.all([loadAboutStats().catch(() => null), loadHomeCardFigures().catch(() => null)]);
  return { stats, totals };
}
