import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { seedCrawlState } from "@/lib/crawlSeed";
import { DEFAULT_DRINK_LANE, activeDrinkLane } from "@/lib/drinkLanes";
import { loadDrinkBrandLandings } from "@/lib/drinkBrandLanding.server";
import { isMapLensDrinkCategory } from "@/lib/drinks";
import { filterMapVenues } from "@/lib/filterMapVenues";
import { filtersForDrinkPriceLens } from "@/lib/mapExperienceLens";
import { pricedLandingMapHref } from "@/lib/pricedLanding";
import { mapDrinkLensSelection } from "@/lib/pubMap";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { slimVenuesToPins } from "@/lib/slimPins";
import type { SlimVenue } from "@/lib/venuesSlim";
import { type Venue } from "@/lib/venues";

// The drink-brand catalogue and map arrival must agree with the published
// pages. A canonical draught-pint name has a slug, but its page appears only
// when the existing publication floor is met.

const SLIM_FILE = path.join(process.cwd(), "public", "data", "venues_slim.json");

// Astra plan lane 1.5, second half. A published page's primary action is
// `/map?brand=<slug>`, and the arrival has to show that brand's pubs. Deciding
// the brand is not enough: the map paints SLIM pins, which carry no price rows,
// so a brand the filter cannot see on a pin empties the map instead of
// repricing it.
//
// public/data/venues_slim.json is the generated artifact the map actually
// fetches, so the fence reads it and runs the real pin pipeline over it.
async function londonMapPins(): Promise<Venue[]> {
  const payload = JSON.parse(await readFile(SLIM_FILE, "utf8")) as unknown;
  const rows = (rowsFromSlimPayload(payload) ?? []) as SlimVenue[];
  return slimVenuesToPins(rows);
}

// The filters PubMap hands filterMapVenues for this arrival: the URL seed,
// then the drink-price lens, which stands brand refinements down for a
// non-beer lens and leaves them alone for beer.
function arrivalFilters(brandSlug: string) {
  const href = pricedLandingMapHref({ brandSlug });
  const seeded = seedCrawlState(href.slice(href.indexOf("?")));
  const { mapDrinkLensCategory } = mapDrinkLensSelection({
    drinkCategory: seeded.filters.drinkCategory,
    experienceLens: "all",
    isMapLensDrinkCategory,
    activeDrinkLane,
    defaultDrinkLane: DEFAULT_DRINK_LANE,
  });
  return {
    seeded,
    effective: filtersForDrinkPriceLens(seeded.filters, mapDrinkLensCategory),
  };
}

describe("the map arrival every published drink page offers", () => {
  it("shows that brand's pubs, for every page the shipped dataset publishes", async () => {
    const pins = await londonMapPins();
    expect(pins.length).toBeGreaterThan(0);

    for (const { slug, brandLabel } of await loadDrinkBrandLandings()) {
      const { seeded, effective } = arrivalFilters(slug);
      expect(seeded.filters.drinkBrand, `${brandLabel} arrives on an unrepriced map`).toBe(slug);

      const shown = filterMapVenues(pins, effective, () => false);
      expect(shown.length, `${brandLabel} arrives on an empty map`).toBeGreaterThan(0);
    }
  });

  it("narrows the map rather than passing every pin through", async () => {
    // A brand filter that matched everything would satisfy the count above
    // without repricing anything.
    const pins = await londonMapPins();
    const shown = filterMapVenues(pins, arrivalFilters("pravha").effective, () => false);

    expect(shown.length).toBeLessThan(pins.length);
    for (const pin of shown) {
      expect(pin.filterHints?.drinkText ?? "").toContain("pravha");
    }
  });
});
