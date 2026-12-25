
import { describe, expect, it } from "vitest";

import { outerLondonOwnerForPub } from "@/lib/outerLondonOwnership.mjs";
import { stableVenueIdFromKey, venueGroupingKey } from "@/scripts/lib/venueCanonicalization.mjs";

describe("a base pub whose curated record was merged away", () => {
  it("is owned by the venue that kept it", () => {
    const pub = { name: "Mc Glynn's Bar", address: "70, Willesden Lane, London, NW6 7SX", lat: 51.5434, lng: -0.1948 };
    const ownId = stableVenueIdFromKey(
      venueGroupingKey({ pub_name: pub.name, address: pub.address, latitude: pub.lat, longitude: pub.lng }),
    );
    const kept = { id: "venue-kept", name: "McGlynn’s Bar", lat: 51.5434, lng: -0.1948 };
    expect(outerLondonOwnerForPub(pub, [kept])).toBeNull();
    expect(outerLondonOwnerForPub(pub, [kept], { [ownId]: "venue-kept" })).toBe("venue-kept");
  });
});
