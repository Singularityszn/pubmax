import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  uberRideHref,
  venueToGetHomeHandoff,
  type GetHomeHandoffVenue,
} from "@/lib/getHomeHandoff";

const VENUE: GetHomeHandoffVenue = {
  name: "The Handoff Arms",
  latitude: 51.51331234,
  longitude: -0.13495678,
  addressLine: "1 Test Street, London",
};

const UBER_CLIENT_ID = "test-uber-client-id";

describe("getHomeHandoff builders", () => {
  const originalUberClientId = process.env.NEXT_PUBLIC_UBER_CLIENT_ID;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_UBER_CLIENT_ID = UBER_CLIENT_ID;
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_UBER_CLIENT_ID = originalUberClientId;
  });

  it("refuses viewer coordinate fields on the venue record", () => {
    expect(() =>
      uberRideHref({
        ...VENUE,
        lat: 51.5,
      } as GetHomeHandoffVenue & { lat: number }),
    ).toThrow(/refuses viewer coordinates/i);
    expect(() =>
      venueToGetHomeHandoff({
        name: VENUE.name,
        latitude: VENUE.latitude,
        longitude: VENUE.longitude,
        address: VENUE.addressLine,
        fromLat: 51.5,
      } as {
        name: string;
        latitude: number;
        longitude: number;
        address: string;
        fromLat: number;
      }),
    ).toThrow(/refuses viewer coordinates/i);
  });
});
