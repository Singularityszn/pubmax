import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { readWorkingTreeCommitSha, requireDataRevision } from "@/lib/dataRevision.mjs";

async function main() {
  // The imports read this value at module load, before Next runs.
  const revision = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
  process.env.NEXT_PUBLIC_SW_VERSION = revision;
  const { buildUkTownPints } = await import("@/lib/ukTownPintsBuild.server");
  const { towns, cities, passing } = await buildUkTownPints();
  if (towns.length === 0) throw new Error("town pints: no town passes the floor");
  const file = path.join("data", "generated", "uk_town_pints.json");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ revision, towns, cities })}\n`, "utf8");
  console.log(`town pints: ${towns.length} of ${passing} towns above the floor -> ${file}`);
}

void main();
