import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { readWorkingTreeCommitSha, requireDataRevision } from "@/lib/dataRevision.mjs";

async function main() {
  // The imports read this value at module load, before Next runs.
  const revision = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
  process.env.NEXT_PUBLIC_SW_VERSION = revision;
  const { buildNearDrinks } = await import("@/lib/nearDrinksBuild.server");
  const files = await buildNearDrinks();
  const folder = path.join("data", "generated", "near_drinks");
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  for (const [drink, areas] of files) {
    await writeFile(path.join(folder, `${drink}.json`), `${JSON.stringify({ revision, pack: areas })}\n`, "utf8");
  }
  const pubs = Object.values(files.get("pint") ?? {}).flat().length;
  if (pubs === 0) throw new Error("near drinks: no pub lists a pint");
  console.log(`near drinks: ${files.size} drinks, ${pubs} pubs with a pint -> ${folder}`);
}

void main();
