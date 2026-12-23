import "server-only";

import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";

import { log } from "@/lib/log";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";

// Each path is literal, so the deploy traces the file into the function that opens it.
const readers = {
  about_figures: () => fs.readFile(path.join(process.cwd(), "data", "generated", "about_figures.json"), "utf8"),
  guide_links: () => fs.readFile(path.join(process.cwd(), "data", "generated", "guide_links.json"), "utf8"),
  pint_index_figures: () => fs.readFile(path.join(process.cwd(), "data", "generated", "pint_index_figures.json"), "utf8"),
};

function unpack<T>(raw: string): T {
  const { revision, pack } = JSON.parse(raw) as { revision: string; pack: T };
  if (revision !== MAP_DATA_REVISION) throw new Error("prepared for another revision");
  return pack;
}

function unread(name: string, error: unknown): null {
  log("error", "build_pack.unread", { name, error: error instanceof Error ? error.message : String(error) });
  return null;
}

/**
 * A file scripts/build_discover_board.mjs ships in data/generated. Null outside production,
 * and when the file is missing or another build wrote it: the caller then works the answer out.
 */
export async function readBuildPack<T>(name: keyof typeof readers): Promise<T | null> {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    return unpack<T>(await readers[name]());
  } catch (error) {
    return unread(name, error);
  }
}

/**
 * How many prices we list. Null outside a production build, and the pages then print no line.
 * An async read here would let the map's loading screen go out ahead of its pins.
 */
export function readUkPriceTotals(): UkPriceTotals | null {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    return unpack<UkPriceTotals>(readFileSync(path.join(process.cwd(), "data", "generated", "uk_price_totals.json"), "utf8"));
  } catch (error) {
    return unread("uk_price_totals", error);
  }
}
