import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { londonDayKey } from "@/lib/londonHour";
import { loadLondonPintRanking } from "@/lib/londonPintRanking.server";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { buildSocialAlternatives, type SocialAlternatives } from "@/lib/socialAlternatives";
import { loadSocialAlternatives } from "@/lib/socialAlternatives.server";
import { tonightCheapPints, type TonightCheapPintCandidate } from "@/lib/tonightCheapPints";

const SOCIAL_PINT_LIMIT = 8;

type SocialPricePack = {
  revision: string;
  candidates: TonightCheapPintCandidate[];
  alternatives: SocialAlternatives;
};

async function readPrices(day: string) {
  const raw = await fs.readFile(path.join(process.cwd(), "data", "generated", "social_feed_prices.json"), "utf8");
  const { revision, candidates, alternatives } = JSON.parse(raw) as SocialPricePack;
  if (
    revision !== MAP_DATA_REVISION || !Array.isArray(candidates) || alternatives?.priceRead !== "ready" ||
    !Array.isArray(alternatives.prices) || !Array.isArray(alternatives.crawls)
  ) {
    throw new Error("Invalid Social price pack");
  }
  return { pints: tonightCheapPints(candidates, SOCIAL_PINT_LIMIT, day), alternatives };
}

// Only public prices are shared. Access, open tables and the launch switch stay per request.
let cached: { day: string; prices: ReturnType<typeof readPrices> } | undefined;

export async function loadSocialFeedPrices(friendsEnabled: boolean) {
  // next dev does not run the Discover build.
  if (process.env.NODE_ENV === "development") {
    const [pints, alternatives] = await Promise.all([
      loadLondonPintRanking(SOCIAL_PINT_LIMIT).catch(() => []),
      friendsEnabled ? loadSocialAlternatives() : undefined,
    ]);
    return { pints, alternatives };
  }

  const day = londonDayKey(Date.now());
  if (cached?.day !== day) cached = { day, prices: readPrices(day) };
  const { prices } = cached;
  try {
    const { pints, alternatives } = await prices;
    return { pints, alternatives: friendsEnabled ? alternatives : undefined };
  } catch {
    // Retry a failed read on the next visit. Never rebuild the catalogue on a request.
    if (cached?.prices === prices) cached = undefined;
    return { pints: [], alternatives: friendsEnabled ? buildSocialAlternatives([], null) : undefined };
  }
}
