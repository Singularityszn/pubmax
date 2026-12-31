import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { londonDayKey } from "@/lib/londonHour";
import { log } from "@/lib/log";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { summariseSpoonsBeers, type SpoonsBeerSummary, type SpoonsPub } from "@/lib/spoonsBeerPrices";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

let pubs: Promise<SpoonsPub[]> | undefined;

/** The build writes the file. Development and tests have no build, so they work it out. */
function readPubs(): Promise<SpoonsPub[]> {
  return pubs ??= (process.env.NODE_ENV === "production"
    ? readFile(path.join(process.cwd(), "data", "generated", "spoons_beer_prices.json"), "utf8").then((text) => JSON.parse(text) as SpoonsPub[])
    : import("@/lib/spoonsBeerPricesBuild.server").then(({ buildSpoonsBeerPrices }) => buildSpoonsBeerPrices())
  ).catch((error) => {
    pubs = undefined;
    throw error;
  });
}

/** The newest price day held, recent or not, so the sitemap's date stands still while prices age out. */
export async function newestSpoonsBeerRead(now: number = Date.now()): Promise<string | null> {
  const today = londonDayKey(now);
  const pubs = await readPubs().catch(() => []);
  return pubs.flatMap(({ pints }) => Object.values(pints).map(([, day]) => day))
    .reduce<string | null>((newest, day) => day <= today && (!newest || day > newest) ? day : newest, null);
}

let held: { day: string; summary: SpoonsBeerSummary | null } | null = null;

/** Today's prices, or null when none are recent or the read failed. The rest of the page stands without them. */
export async function loadSpoonsBeerPrices(now: number = Date.now()): Promise<SpoonsBeerSummary | null> {
  const day = londonDayKey(now);
  if (held?.day === day) return held.summary;
  try {
    const open = (await readPubs()).filter(({ id }) => !isVerifiedClosedVenue(id));
    held = { day, summary: summariseSpoonsBeers(open, regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS), day) };
    return held.summary;
  } catch (error) {
    log("error", "spoons_beer_prices.read_failed", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
