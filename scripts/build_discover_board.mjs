#!/usr/bin/env node
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { readWorkingTreeCommitSha, requireDataRevision } from "../lib/dataRevision.mjs";

/** Names the revision, then loads the board's modules: they read it at module load, before Next runs. */
export async function loadBoardModules() {
  process.env.NEXT_PUBLIC_SW_VERSION = requireDataRevision(process.env, {
    workingTreeSha: readWorkingTreeCommitSha(),
  });
  return Promise.all([
    import("../lib/aboutFigures.server.ts"),
    import("../lib/cheapestHunt.server.ts"),
    import("../lib/discoverBoard.ts"),
    import("../lib/dataFreshness.ts"),
    import("../lib/drinkBrandPlaceLanding.ts"),
    import("../lib/londonPintRanking.server.ts"),
    import("../lib/guideLinks.server.ts"),
    import("../lib/londonHour.ts"),
    import("../lib/pintIndexFigures.server.ts"),
    import("../lib/socialAlternatives.server.ts"),
    import("../lib/streetRound.server.ts"),
    import("../lib/streetRoundBuild.server.ts"),
    import("../lib/tonightCheapPints.ts"),
    import("../lib/ukPriceTotals.server.ts"),
    import("../lib/venuePriceIndex.ts"),
  ]);
}

/** `modules` is the result of `loadBoardModules`. This function loads no module of its own. */
export async function main(modules) {
  const [
    { buildAboutPack },
    { buildHuntBundleLane },
    { DISCOVER_BOARD_LIMIT, DISCOVER_BOARD_PATH, discoverBoardFromVenues },
    { PINT_DATASET_OBSERVED_AT },
    { buildDrinkBrandPlaceLanding },
    { loadLondonPintCandidates },
    { buildGuidePack },
    { londonDayKey },
    { buildPintIndexPack },
    { loadSocialAlternatives },
    { STREET_ROUND_PLACES },
    { buildStreetRound },
    { tonightCheapPints },
    { countUkPrices },
    { getPricedVenues },
  ] = modules;
  // First, because the rankings below read the hunt.
  const lane = await buildHuntBundleLane();
  if (lane.pints.length === 0 || lane.unavailableCities.length > 0) {
    throw new Error("cheapest hunt: the national price read is incomplete");
  }
  await mkdir(path.join("data", "generated"), { recursive: true });
  await writeFile(
    path.join("data", "generated", "cheapest_hunt.json"),
    `${JSON.stringify({ revision: process.env.NEXT_PUBLIC_SW_VERSION, lane })}\n`,
    "utf8",
  );

  // Read by lib/buildPack.server.ts. The totals go first, because loadHomeCardFigures reads them back.
  for (const [name, build] of [["uk_price_totals", countUkPrices], ["about_figures", buildAboutPack], ["guide_links", buildGuidePack], ["pint_index_figures", buildPintIndexPack]]) {
    const pack = { revision: process.env.NEXT_PUBLIC_SW_VERSION, pack: await build() };
    await writeFile(path.join("data", "generated", `${name}.json`), `${JSON.stringify(pack)}\n`, "utf8");
  }

  const output = path.join("public", DISCOVER_BOARD_PATH);
  const rankedOn = londonDayKey(Date.now());
  const candidates = await loadLondonPintCandidates();
  const ranking = tonightCheapPints(candidates, DISCOVER_BOARD_LIMIT, rankedOn);
  const venues = await getPricedVenues();
  const board = { ...discoverBoardFromVenues(venues, PINT_DATASET_OBSERVED_AT.toISOString(), ranking), rankedOn };
  if (board.baselines.length === 0) {
    throw new Error(
      "discover board: the dataset yielded no priced venues, refusing to write an empty board",
    );
  }
  const alternatives = await loadSocialAlternatives();
  if (alternatives.priceRead !== "ready") throw new Error("Social price data is unavailable");
  // Social checks the twelve-month window on each visit, even across a change of day.
  const social = { revision: process.env.NEXT_PUBLIC_SW_VERSION, candidates, alternatives };
  const socialPath = path.join("data", "generated", "social_feed_prices.json");
  await mkdir(path.dirname(socialPath), { recursive: true });
  await writeFile(socialPath, `${JSON.stringify(social)}\n`, "utf8");

  const rounds = {};
  for (const { borough } of STREET_ROUND_PLACES) {
    const landing = buildDrinkBrandPlaceLanding("borough", borough, "guinness", venues);
    const round = landing && await buildStreetRound(landing);
    if (round) rounds[borough] = round;
  }
  const streetPack = { revision: process.env.NEXT_PUBLIC_SW_VERSION, rounds };
  await writeFile(path.join("data", "generated", "street_rounds.json"), `${JSON.stringify(streetPack)}\n`, "utf8");

  const out = path.join(process.cwd(), output);
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(board)}\n`, "utf8");
  console.log(
    `discover board: ${board.cheapest.length} ranked rows, ${board.baselines.length} baselines -> ${output}`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(await loadBoardModules());
}
