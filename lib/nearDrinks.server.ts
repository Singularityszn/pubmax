import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { londonDayKey } from "@/lib/londonHour";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import type { NearDrinkArea, NearDrinkId, NearDrinkPrice, NearDrinkPubRow } from "@/lib/nearDrinks";
import type { NearDrinkFile } from "@/lib/nearDrinksBuild.server";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

const files = new Map<NearDrinkId, Promise<NearDrinkFile>>();

async function readFile(drink: NearDrinkId): Promise<NearDrinkFile> {
  const raw = await fs.readFile(path.join(process.cwd(), "data", "generated", "near_drinks", `${drink}.json`), "utf8");
  const { revision, pack } = JSON.parse(raw) as { revision: string; pack: NearDrinkFile };
  if (process.env.NODE_ENV === "production" && revision !== MAP_DATA_REVISION) {
    throw new Error("near drinks: run npm run build:near-drinks for this revision");
  }
  return pack;
}

/** One read for each drink. A failed read is not kept, so the next request tries again. */
function fileFor(drink: NearDrinkId): Promise<NearDrinkFile> {
  let read = files.get(drink);
  if (!read) {
    read = readFile(drink);
    files.set(drink, read);
    read.catch(() => files.delete(drink));
  }
  return read;
}

/** The cheapest price of each size that is still inside the window. The file lists each size cheapest first. */
function currentPrices(prices: readonly NearDrinkPrice[], firstDay: string, today: string): NearDrinkPrice[] {
  const sizes = new Set<string | null>();
  return prices.filter(([, , size, day]) => {
    if (day < firstDay || day > today || sizes.has(size)) return false;
    sizes.add(size);
    return true;
  });
}

function currentPubs(pubs: NearDrinkArea["pubs"], firstDay: string, today: string): NearDrinkPubRow[] {
  return pubs.flatMap(([id, name, lat, lng, prices]) => {
    if (isVerifiedClosedVenue(id)) return [];
    const current = currentPrices(prices, firstDay, today);
    return current.length > 0 ? [[id, name, lat, lng, current] as const] : [];
  });
}

/** The pubs in one area that list the drink. Throws when the file cannot be read: that is not an empty area. */
export async function nearDrinkArea(drink: NearDrinkId, cell: string, now = Date.now()): Promise<NearDrinkArea> {
  const file = await fileFor(drink);
  const today = londonDayKey(now);
  return {
    cells: Object.keys(file),
    pubs: currentPubs(file[cell] ?? [], regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS), today),
  };
}
