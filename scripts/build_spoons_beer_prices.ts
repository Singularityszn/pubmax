import { mkdir, writeFile } from "node:fs/promises";

import { readWorkingTreeCommitSha, requireDataRevision } from "@/lib/dataRevision.mjs";

async function main() {
  // The import reads this value at module load, before Next runs.
  process.env.NEXT_PUBLIC_SW_VERSION = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
  const { buildSpoonsBeerPrices } = await import("@/lib/spoonsBeerPricesBuild.server");
  const pubs = await buildSpoonsBeerPrices();
  if (pubs.length === 0) throw new Error("No Wetherspoons pint prices were found");
  await mkdir("data/generated", { recursive: true });
  await writeFile("data/generated/spoons_beer_prices.json", JSON.stringify(pubs));
  console.log("Pint prices at %d Wetherspoons.", pubs.length);
}

void main();
