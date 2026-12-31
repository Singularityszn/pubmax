import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { readWorkingTreeCommitSha, requireDataRevision } from "@/lib/dataRevision.mjs";

async function main() {
  // The imports read this value at module load, before Next runs.
  const revision = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
  process.env.NEXT_PUBLIC_SW_VERSION = revision;
  const { buildGuinnessZero } = await import("@/lib/guinnessZeroBuild.server");
  const { towns, pubs } = await buildGuinnessZero();
  if (pubs.length === 0) throw new Error("guinness zero: no pub lists one");
  const file = path.join("data", "generated", "guinness_zero.json");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ revision, towns, pubs })}\n`, "utf8");
  console.log(`guinness zero: ${pubs.length} pubs, ${towns.length} towns -> ${file}`);
}

void main();
