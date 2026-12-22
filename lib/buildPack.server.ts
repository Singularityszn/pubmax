import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { log } from "@/lib/log";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";

/**
 * A file scripts/build_discover_board.mjs ships in data/generated. Null outside production,
 * and when the file is missing or another build wrote it: the caller then works the answer out.
 */
export async function readBuildPack<T>(name: "about_figures" | "guide_links"): Promise<T | null> {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    const raw = await fs.readFile(path.join(process.cwd(), "data", "generated", `${name}.json`), "utf8");
    const { revision, pack } = JSON.parse(raw) as { revision: string; pack: T };
    if (revision !== MAP_DATA_REVISION) throw new Error("prepared for another revision");
    return pack;
  } catch (error) {
    log("error", "build_pack.unread", { name, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
