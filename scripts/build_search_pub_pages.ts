import { mkdir, writeFile } from "node:fs/promises";

import { buildSearchPubPages } from "@/lib/searchPubPagesBuild.server";

async function main() {
  const pages = await buildSearchPubPages();
  if (!pages.length) throw new Error("No national pub page qualifies for search");
  await mkdir("data/generated", { recursive: true });
  await writeFile("data/generated/search_pub_pages.json", JSON.stringify(pages));
  console.log("Search may list %d national pub pages.", pages.length);
}

void main();
