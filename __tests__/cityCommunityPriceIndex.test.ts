import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readCityCommunityPriceCategoryIndex } from "@/lib/cityCommunityPriceIndex.server";
import { __resetCommunityPrices, submitCommunityPrice } from "@/lib/communityPriceStore";

const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

describe("readCityCommunityPriceCategoryIndex (memory backend)", () => {
  beforeEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  afterEach(() => {
    __resetCommunityPrices();
    if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
    if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
  });

  it("reads one city's category index without another city's or national base pubs' rows", async () => {
    for (const venueId of ["venue-bat-a1", "venue-mcr-b2", "venue-uk-n3", "venue-c4"]) {
      await submitCommunityPrice({ venueId, drinkCategory: "beer", priceGbp: 5, actor: venueId }, 1_000);
    }

    const bath = await readCityCommunityPriceCategoryIndex(["beer"], "bath", 10_000);
    const london = await readCityCommunityPriceCategoryIndex(["beer"], "london", 10_000);

    expect(bath.prices.map((row) => row.venueId)).toEqual(["venue-bat-a1"]);
    expect(london.prices.map((row) => row.venueId)).toEqual(["venue-c4"]);
  });
});
