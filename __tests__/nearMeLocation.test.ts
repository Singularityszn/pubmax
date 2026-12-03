import { describe, expect, it } from "vitest";

import {
  NEAR_ME_LOCATION_OPTIONS,
  nearMeLocationFailure,
  nearMeLocationMessage,
} from "@/lib/nearMeLocation";

describe("nearMeLocationFailure", () => {
  it("reads each browser error code as its own reason", () => {
    expect(nearMeLocationFailure({ code: 1 })).toBe("denied");
    expect(nearMeLocationFailure({ code: 2 })).toBe("position");
    expect(nearMeLocationFailure({ code: 3 })).toBe("timeout");
  });

  it("never claims a denial it was not told about", () => {
    expect(nearMeLocationFailure({ code: 99 })).toBe("position");
    expect(nearMeLocationFailure(null)).toBe("position");
    expect(nearMeLocationFailure(undefined)).toBe("position");
  });
});

describe("nearMeLocationMessage", () => {
  it("names the reason and a way on for every failure", () => {
    for (const failure of ["denied", "timeout", "position", "unsupported"] as const) {
      const message = nearMeLocationMessage(failure);
      expect(message.length, `${failure} has copy`).toBeGreaterThan(0);
      expect(message, `${failure} hands the reader somewhere to go`).toMatch(
        /Pick an area|pick an area/,
      );
      expect(message.includes("—"), `${failure} is em-dash free`).toBe(false);
    }
  });

  it("names a denial and both ways on", () => {
    expect(nearMeLocationMessage("denied")).toBe(
      "Location access was denied. Pick an area or allow location in your browser settings.",
    );
  });

  it("tells a timeout apart from a denial", () => {
    expect(nearMeLocationMessage("timeout")).toBe(
      "We could not get your location in time. Try again or pick an area.",
    );
    expect(nearMeLocationMessage("timeout")).not.toBe(nearMeLocationMessage("denied"));
  });

  it("says so when the browser has no geolocation at all", () => {
    expect(nearMeLocationMessage("unsupported")).toBe(
      "This browser cannot share your location. Pick an area instead.",
    );
  });
});

describe("near me request options", () => {
  it("carries a finite timeout, so a failure arrives instead of hanging", () => {
    expect(Number.isFinite(NEAR_ME_LOCATION_OPTIONS.timeout)).toBe(true);
    expect(NEAR_ME_LOCATION_OPTIONS.timeout).toBeGreaterThan(0);
  });
});
