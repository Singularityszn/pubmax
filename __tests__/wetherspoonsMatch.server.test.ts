import { describe, expect, it } from "vitest";

import {
  loadWetherspoonsDirectoryPubs,
  matchedWetherspoonsVenueIds,
  wetherspoonsDirectoryMatcher,
} from "@/lib/wetherspoonsMatch.server";

describe("wetherspoons directory match", () => {
  it("refuses a same-name hit outside the 250 m window", async () => {
    const pubs = await loadWetherspoonsDirectoryPubs();
    const match = wetherspoonsDirectoryMatcher(pubs)({
      name: "The Ice Wharf - JD Wetherspoon",
      lat: 51.5,
      lng: -0.1,
    });
    expect(match).toBeNull();
  });

  it("returns only the venue ids that join the directory", async () => {
    const ids = await matchedWetherspoonsVenueIds([
      {
        id: "ice-wharf",
        name: "The Ice Wharf - JD Wetherspoon",
        lat: 51.5404,
        lng: -0.145649,
      },
      {
        id: "indie",
        name: "The Local Arms",
        lat: 51.54,
        lng: -0.14,
      },
    ]);
    expect([...ids]).toEqual(["ice-wharf"]);
  });
});
