import { describe, expect, it } from "vitest";

import {
  matchesStrictBuildQuarantineIdentity,
  publishedQuarantineLeakValidationErrors,
  validatePostcodeCoordinateQuarantine,
} from "../scripts/lib/postcodeCoordinateConsistency.mjs";
import type { PostcodeCoordinateRow } from "../scripts/lib/postcodeCoordinateConsistency.mjs";

const lincolnRow = {
  app_price_id: "app_price_000339",
  pub_name: "The Lincoln Arms",
  address: "EN1 1QT",
  latitude: 51.5332,
  longitude: -0.1222,
};

const osmPubs = [
  {
    name: "Bush Hill Park",
    postcode: "EN1 1BA",
    lat: 51.6415276,
    lng: -0.0687715,
  },
];

const lincolnQuarantine = {
  appPriceId: "app_price_000339",
  pubName: "The Lincoln Arms",
  postcode: "EN1 1QT",
  latitude: 51.5332,
  longitude: -0.1222,
  reason:
    "Two real same-named pubs match opposing fields, so price ownership is unresolved.",
};

function validate(rows: PostcodeCoordinateRow[], quarantineRows: unknown[]) {
  return validatePostcodeCoordinateQuarantine({
    rows,
    osmPubs,
    quarantineRegistry: { rows: quarantineRows },
  });
}

describe("postcode-coordinate quarantine registry", () => {
  it("fails loudly when a published row leaks within measured coordinate tolerance", () => {
    const leakedRow = {
      ...lincolnRow,
      app_price_id: "app_price_reassigned",
      address: "155 Percival Road, Enfield EN1 1QT, UK",
      latitude: 51.53320005,
      longitude: -0.12220005,
    };

    expect(
      publishedQuarantineLeakValidationErrors({
        publishedRows: [leakedRow],
        quarantineRows: [lincolnQuarantine],
      }),
    ).toEqual([
      "invalid postcode-coordinate quarantine: app_price_000339 (The Lincoln Arms) reached the product dataset",
    ]);
    expect(
      matchesStrictBuildQuarantineIdentity(leakedRow, lincolnQuarantine),
    ).toBe(false);
  });

  it("applies one exact, reasoned row decision", () => {
    const result = validate([lincolnRow], [lincolnQuarantine]);

    expect(result.invalidQuarantines).toEqual([]);
    expect(result.appliedQuarantines).toHaveLength(1);
    expect(result.unquarantinedContradictions).toEqual([]);
  });
});
