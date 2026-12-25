import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { type VenuePrice } from "@/lib/venues";

const appRows = JSON.parse(
  readFileSync(
    process.env.POSTCODE_APP_DATASET_PATH ??
      join(process.cwd(), "public/data/pint_prices_app_dataset.json"),
    "utf8",
  ),
) as VenuePrice[];

describe("postcode-coordinate consistency", () => {
  it("does not ship the Lincoln Arms row that conflates Enfield with King's Cross", () => {
    const contradictoryRow = appRows.find(
      (row) =>
        row.pub_name === "The Lincoln Arms" &&
        row.address === "EN1 1QT" &&
        row.latitude === 51.5332 &&
        row.longitude === -0.1222,
    );

    expect(contradictoryRow).toBeUndefined();
  });
});
