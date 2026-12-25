import { describe, expect, it, vi } from "vitest";

import * as loadOut from "@/lib/out/loadOut";
import {
  loadTodayOutAnswer,
} from "@/lib/todayListings.server";

const NOW = new Date("2026-08-16T21:00:00.000Z").getTime();

describe("today listings spine", () => {
  it("loads Out with the same tonight API day as /tonight", async () => {
    const buildOut = vi.spyOn(loadOut, "buildOutResponse").mockResolvedValue({
      status: "ready",
      events: [],
      openPlans: [],
      attribution: [],
      providers: [],
      observedAt: {},
      listingsStatus: "ready",
      venueMatch: "ready",
    });

    await loadTodayOutAnswer(NOW);

    expect(buildOut).toHaveBeenCalledWith(
      { city: "london", day: "today", audience: "vibes" },
      { now: NOW },
    );

    buildOut.mockRestore();
  });
});
