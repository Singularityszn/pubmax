import { mkdir, writeFile } from "node:fs/promises";

import { readWorkingTreeCommitSha, requireDataRevision } from "@/lib/dataRevision.mjs";

async function main() {
  // The import reads this value at module load, before Next runs.
  process.env.NEXT_PUBLIC_SW_VERSION = requireDataRevision(process.env, { workingTreeSha: readWorkingTreeCommitSha() });
  const { buildSearchPubPages } = await import("@/lib/searchPubPagesBuild.server");
  const pages = await buildSearchPubPages();
  if (!pages.length) throw new Error("No national pub page qualifies for search");
  await mkdir("data/generated", { recursive: true });
  await writeFile("data/generated/search_pub_pages.json", JSON.stringify(pages));
  console.log("Search may list %d national pub pages.", pages.length);
}

void main();
