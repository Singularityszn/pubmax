import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { formatGbp } from "@/lib/formatGbp";
import { WELCOME_PUB, type WelcomePub } from "@/lib/onboardingWelcome";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
import type { SlimVenue } from "@/lib/venuesSlim";

let loaded: WelcomePub | null = null;

/** The welcome card's pub at its listed pint price, or null when the data holds no such price. */
export async function loadWelcomePub(): Promise<WelcomePub | null> {
  if (loaded) return loaded;
  try {
    const raw = await readFile(join(process.cwd(), "public", "data", "venues_slim.json"), "utf8");
    const rows = omitClosedCuratedVenues((rowsFromSlimPayload(JSON.parse(raw)) ?? []) as SlimVenue[]);
    const venue = rows.find(({ id }) => id === WELCOME_PUB.venueId);
    const price = venue ? comparableVenuePint(venue) : null;
    loaded = venue && price !== null
      ? { name: venue.name, price: `${formatGbp(price)} a pint`, photoId: WELCOME_PUB.photoId }
      : null;
    return loaded;
  } catch {
    return null;
  }
}
