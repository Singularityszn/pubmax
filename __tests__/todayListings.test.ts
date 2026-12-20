import { describe, expect, it, vi } from "vitest";

import * as loadOut from "@/lib/out/loadOut";
import * as whatsOnStore from "@/lib/whatsOnStore";
import {
  loadTodayOutAnswer,
  loadTodayWhatsOnAnswer,
} from "@/lib/todayListings.server";

const NOW = new Date("2026-08-16T21:00:00.000Z").getTime();
const NOW_ISO = new Date(NOW).toISOString();

describe("today listings spine", () => {
  it("loads What's-On with the live spine, not baseline-only", async () => {
    const loadWhatsOn = vi.spyOn(whatsOnStore, "loadWhatsOn").mockResolvedValue({
      rows: [],
      readStatus: "ready",
      servedAt: NOW_ISO,
      revalidation: { status: "measured" },
      sourceObservedAt: null,
      sourceFreshnessKind: "unknown",
      kindObservedAt: {},
      localityBasis: "london-default",
      asOf: null,
    });

    await loadTodayWhatsOnAnswer(NOW);

    expect(loadWhatsOn).toHaveBeenCalledWith({ window: "tonight" }, { now: NOW });
    expect(loadWhatsOn.mock.calls[0]?.[1]?.fetchLive).toBeUndefined();

    loadWhatsOn.mockRestore();
  });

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
