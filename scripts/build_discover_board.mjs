#!/usr/bin/env node
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { readWorkingTreeCommitSha, requireDataRevision } from "../lib/dataRevision.mjs";

async function main() {
  // The board's imports read this value at module load, before Next runs.
  process.env.NEXT_PUBLIC_SW_VERSION = requireDataRevision(process.env, {
    workingTreeSha: readWorkingTreeCommitSha(),
  });
  const [
    { DISCOVER_BOARD_LIMIT, DISCOVER_BOARD_PATH, discoverBoardFromVenues },
    { PINT_DATASET_OBSERVED_AT },
    { loadLondonPintRanking },
    { londonDayKey },
    { getPricedVenues },
  ] = await Promise.all([
    import("../lib/discoverBoard.ts"),
    import("../lib/dataFreshness.ts"),
    import("../lib/londonPintRanking.server.ts"),
    import("../lib/londonHour.ts"),
    import("../lib/venuePriceIndex.ts"),
  ]);
  const output = path.join("public", DISCOVER_BOARD_PATH);
  const rankedOn = londonDayKey(Date.now());
  const ranking = await loadLondonPintRanking(DISCOVER_BOARD_LIMIT, rankedOn);
  const venues = await getPricedVenues();
  const board = { ...discoverBoardFromVenues(venues, PINT_DATASET_OBSERVED_AT.toISOString(), ranking), rankedOn };
  if (board.baselines.length === 0) {
    throw new Error(
      "discover board: the dataset yielded no priced venues, refusing to write an empty board",
    );
  }
  const out = path.join(process.cwd(), output);
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(board)}\n`, "utf8");
  console.log(
    `discover board: ${board.cheapest.length} ranked rows, ${board.baselines.length} baselines -> ${output}`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
