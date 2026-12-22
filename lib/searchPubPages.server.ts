import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

/** A national pub page that search may list. Every other national pub page is noindex. */
export type SearchPubPage = {
  id: string;
  name: string;
  address: string;
  /** The town the pub's own address names. */
  town: string;
  borough?: string;
  /** The listed pint, where a menu states its size. A London page can stand on its other drinks. */
  pint?: { priceGbp: number; pintName: string; observedOn: string };
  /** The other kinds of drink on a London pub's menu, as a sentence prints them. */
  choices?: string;
  /** Another page has this name and borough, so the title adds the postcode. */
  sharedName?: true;
  /** The newest price read on the page. */
  lastModified?: string;
  nearby: { id: string; name: string; metres: number }[];
};

let held: Promise<ReadonlyMap<string, SearchPubPage>> | undefined;

/**
 * The build writes the pages once (scripts/build_search_pub_pages.ts), so the sitemap and each page's
 * robots tag give one answer. Development and tests have no build, so they work it out.
 */
async function read(): Promise<ReadonlyMap<string, SearchPubPage>> {
  const pages: SearchPubPage[] = process.env.NODE_ENV === "production"
    ? JSON.parse(await fs.readFile(path.join(process.cwd(), "data", "generated", "search_pub_pages.json"), "utf8"))
    : await (await import("@/lib/searchPubPagesBuild.server")).buildSearchPubPages();
  return new Map(pages.map((page) => [page.id, page]));
}

export function searchPubPages(): Promise<ReadonlyMap<string, SearchPubPage>> {
  return held ??= read().catch((error) => {
    held = undefined;
    throw error;
  });
}
