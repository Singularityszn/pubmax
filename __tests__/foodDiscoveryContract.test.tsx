// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import {
  lensPriceForVenue,
  type MapLensPrice,
} from "@/lib/mapExperienceLens";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";

// Match the real Eagle source rows so the regression includes its stable map ID.
function eagle(): Venue {
  const dataset = JSON.parse(readFileSync(
    join(process.cwd(), "public/data/pint_prices_app_dataset.json"), "utf8",
  )) as VenuePrice[];
  const rows = dataset.filter((row) =>
    row.pub_name === "The Eagle" && row.address === "215 Askew Rd, London W12 9AZ, UK",
  );
  return { ...defined(groupVenuePrices(rows)[0]), kind: "pub" };
}

const noAlcoholPrices = new Map<string, MapLensPrice>();

describe("food discovery for pubs with stated food service", () => {
  it("does not present a food pub's pint price as a dish anchor", () => {
    const known = eagle();
    const pintPriced = { ...known, cheapestPrice: 5.95 };
    expect(lensPriceForVenue(pintPriced, "food", noAlcoholPrices)).toBeNull();
  });
});
