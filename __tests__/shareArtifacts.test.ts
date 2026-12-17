import { describe, expect, it } from "vitest";

import {
  buildBarTabShareText,
  buildCrawlShareText,
  buildHistoricPubShareText,
  buildPassportShareText,
  buildPintDropShareText,
  buildPlanInviteShareText,
  buildSavedListShareText,
  buildVenueShareText,
  formatPlanInviteSpendBand,
  planInviteSpendBandFromListedPrices,
  whatsappShareHref,
} from "@/lib/shareArtifacts";

describe("buildPlanInviteShareText", () => {
  it("carries title, stop count and start clock", () => {
    expect(
      buildPlanInviteShareText({ title: "Friday in Soho", stopCount: 3, startClock: "19:00" }),
    ).toBe("Friday in Soho · 19:00 · 3 stops. Can you make it?");
  });

  it("singularises one stop", () => {
    expect(
      buildPlanInviteShareText({ title: "Quick one", stopCount: 1, startClock: "18:30" }),
    ).toContain("1 stop");
  });

  it("omits the start clause when the start time is unknown — never invented", () => {
    const text = buildPlanInviteShareText({ title: "Friday in Soho", stopCount: 2, startClock: null });
    expect(text).toBe("Friday in Soho · 2 stops. Can you make it?");
    expect(text).not.toContain("starts");
  });

  it("carries an honest spend band when every stop price is listed", () => {
    expect(
      buildPlanInviteShareText({
        title: "Friday in Soho",
        stopCount: 3,
        startClock: "19:00",
        spendBand: { minGbp: 4.5, maxGbp: 6 },
      }),
    ).toBe(
      "Friday in Soho · 19:00 · 3 stops · £4.50–£6.00 per pint. Can you make it?",
    );
  });

  it("collapses a single-price band to one figure", () => {
    expect(formatPlanInviteSpendBand({ minGbp: 4.5, maxGbp: 4.5 })).toBe("£4.50 per pint");
  });

  it("omits the spend band when any stop price is missing", () => {
    expect(planInviteSpendBandFromListedPrices([4.5, null, 6])).toBeNull();
    expect(
      buildPlanInviteShareText({
        title: "Friday in Soho",
        stopCount: 3,
        startClock: "19:00",
        spendBand: planInviteSpendBandFromListedPrices([4.5, null, 6]),
      }),
    ).toBe("Friday in Soho · 19:00 · 3 stops. Can you make it?");
  });
});

describe("buildPintDropShareText", () => {
  it("names the finder and price when both are known", () => {
    expect(
      buildPintDropShareText({ venueName: "The Test Tavern", priceGbp: 4.5, handle: "@old_ken" }),
    ).toBe("@old_ken logged a pint at The Test Tavern, £4.50. Logged on PUBMAXX.");
  });

  it("reads first-person without a handle", () => {
    expect(buildPintDropShareText({ venueName: "The Test Tavern", priceGbp: 4.5 })).toBe(
      "Logged a pint at The Test Tavern, £4.50. Logged on PUBMAXX.",
    );
  });

  it.each([null, undefined, 0, -1, Number.NaN])(
    "omits the price for dishonest/unknown value %s",
    (priceGbp) => {
      expect(buildPintDropShareText({ venueName: "The Test Tavern", priceGbp })).toBe(
        "Logged a pint at The Test Tavern. Logged on PUBMAXX.",
      );
    },
  );
});

describe("buildCrawlShareText", () => {
  it("includes the round total when the stops carry prices", () => {
    expect(buildCrawlShareText({ title: "Soho Loop", stopCount: 4, totalGbp: 21.4 })).toBe(
      "Soho Loop. 4 stops, £21.40 a round. Listed on PUBMAXX.",
    );
  });

  it("drops the money line when no stop was priced", () => {
    expect(buildCrawlShareText({ title: "Soho Loop", stopCount: 1, totalGbp: 0 })).toBe(
      "Soho Loop. 1 stop. Listed on PUBMAXX.",
    );
  });
});

describe("buildVenueShareText", () => {
  it("leads with the curated cheapest pint when no logged price", () => {
    expect(buildVenueShareText({ name: "The Red Lion", cheapestPintGbp: 4.2 })).toBe(
      "The Red Lion. Pints from £4.20. On the PUBMAXX map.",
    );
  });

  it("prefers the map-authority price without printing its day", () => {
    expect(
      buildVenueShareText({
        name: "The Red Lion",
        cheapestPintGbp: 5.5,
        loggedPintGbp: 4.2,
        loggedDay: "today",
      }),
    ).toBe("The Red Lion. £4.20 a pint. On the PUBMAXX map.");
  });

  it("omits calendar dates from logged pint shares", () => {
    expect(
      buildVenueShareText({
        name: "The Crown",
        loggedPintGbp: 5.1,
        loggedDay: "3 Jul",
      }),
    ).toBe("The Crown. £5.10 a pint. On the PUBMAXX map.");
  });

  it("falls back to curated when a logged figure arrives without a day", () => {
    expect(
      buildVenueShareText({
        name: "The Red Lion",
        cheapestPintGbp: 4.2,
        loggedPintGbp: 3.9,
        loggedDay: "",
      }),
    ).toBe("The Red Lion. Pints from £4.20. On the PUBMAXX map.");
  });

  it("falls back to curated when only the day is present", () => {
    expect(
      buildVenueShareText({
        name: "The Red Lion",
        cheapestPintGbp: 4.2,
        loggedDay: "yesterday",
      }),
    ).toBe("The Red Lion. Pints from £4.20. On the PUBMAXX map.");
  });

  it("stays honest with no price", () => {
    expect(buildVenueShareText({ name: "The Red Lion" })).toBe(
      "The Red Lion, on the PUBMAXX map.",
    );
  });
});

describe("buildBarTabShareText", () => {
  it("frames the venue recap", () => {
    expect(buildBarTabShareText({ venueName: "The Red Lion" })).toBe(
      "Recent pints logged at The Red Lion on PUBMAXX.",
    );
  });
});

describe("buildPassportShareText", () => {
  it("shares the City without calling it a borough", () => {
    expect(buildPassportShareText({
      displayName: "Local", pubs: 1, boroughs: 1, cityVisited: true, pints: 1, isEmpty: false,
    })).toBe("Local · 1 pub · the City of London · 1 pint on PUBMAXX");
    expect(buildPassportShareText({
      displayName: "Local", pubs: 2, boroughs: 2, cityVisited: true, pints: 2, isEmpty: false,
    })).toBe("Local · 2 pubs · 1 borough + the City of London · 2 pints on PUBMAXX");
  });
  it("summarises a stamped passport", () => {
    expect(
      buildPassportShareText({ displayName: "Old Ken", pubs: 12, boroughs: 3, pints: 40, isEmpty: false }),
    ).toBe("Old Ken · 12 pubs · 3 boroughs · 40 pints on PUBMAXX");
  });

  it("singularises a one-of-each passport", () => {
    expect(
      buildPassportShareText({ displayName: "Old Ken", pubs: 1, boroughs: 1, pints: 1, isEmpty: false }),
    ).toBe("Old Ken · 1 pub · 1 borough · 1 pint on PUBMAXX");
  });

  it("invites rather than boasts when the passport is empty", () => {
    expect(
      buildPassportShareText({ displayName: "Old Ken", pubs: 0, boroughs: 0, pints: 0, isEmpty: true }),
    ).toBe("Start a Pint Passport on PUBMAXX. Every pint stamps a page.");
  });
});

describe("buildSavedListShareText", () => {
  it("carries owner, list type and neutral venue count", () => {
    expect(buildSavedListShareText({ owner: "old_ken", listType: "favourites", venueCount: 5 })).toBe(
      "old_ken's favourites list. 5 venues on PUBMAXX.",
    );
  });
});

describe("buildHistoricPubShareText", () => {
  it("prefers the editorial hook", () => {
    expect(
      buildHistoricPubShareText({ name: "Ye Olde Mitre", hook: "Hidden down an alley since 1546." }),
    ).toBe("Hidden down an alley since 1546.");
  });

  it("falls back honestly when the hook is blank", () => {
    expect(buildHistoricPubShareText({ name: "Ye Olde Mitre", hook: "   " })).toBe(
      "Ye Olde Mitre. A historic London pub.",
    );
  });
});

describe("whatsappShareHref", () => {
  it("encodes text plus url in the wa.me idiom", () => {
    expect(whatsappShareHref("A proper pint.", "https://pubmaxxing.com/p/abc")).toBe(
      `https://wa.me/?text=${encodeURIComponent("A proper pint. https://pubmaxxing.com/p/abc")}`,
    );
  });

  it("supports self-contained messages with no url", () => {
    expect(whatsappShareHref("Last train home: 23:42.")).toBe(
      `https://wa.me/?text=${encodeURIComponent("Last train home: 23:42.")}`,
    );
  });
});

describe("buildPlanInviteShareText opener", () => {
  it("starts with a capital even when handed a lower-case title", () => {
    const text = buildPlanInviteShareText({ title: "a night out in Soho", stopCount: 3, startClock: null });
    expect(text.startsWith("A night out in Soho")).toBe(true);
  });
});


describe("friend link sharing", () => {
  it("encodes the complete add URL in an X intent", async () => {
    const { xShareHref } = await import("@/lib/shareSheet");
    const url = "https://pubmaxxing.com/add/mate?t=" + "a".repeat(64);
    const intent = new URL(xShareHref("Add me on PUBMAXX.", url));
    expect(intent.origin + intent.pathname).toBe("https://x.com/intent/tweet");
    expect(intent.searchParams.get("url")).toBe(url);
    expect(intent.searchParams.get("text")).toBe("Add me on PUBMAXX.");
  });
  it("uses the native sheet first and leaves unavailable Instagram sharing for Copy link", async () => {
    const { shareLinkViaSheet } = await import("@/lib/shareSheet");
    const input = { title: "Add me", text: "Add me on PUBMAXX.", url: "https://pubmaxxing.com/add/mate", surface: "add_link" as const };
    expect(await shareLinkViaSheet(input, { shareNatively: async () => "shared", nav: {} })).toBe("shared");
    expect(await shareLinkViaSheet(input, { shareNatively: async () => "cancelled", nav: {} })).toBe("cancelled");
    expect(await shareLinkViaSheet(input, { shareNatively: async () => "unavailable", nav: {} })).toBe("failed");
    let sharedUrl = "";
    expect(await shareLinkViaSheet(input, { shareNatively: async () => "unavailable", nav: { share: async (payload) => { sharedUrl = payload.url ?? ""; } } })).toBe("shared");
    expect(sharedUrl).toBe(input.url);
  });
  it("drops a retired invite before falling back to WhatsApp or recording a share", async () => {
    const { shareNightObject } = await import("@/lib/shareSheet");
    const input = { title: "Friday", text: "Sam, join us.", url: "https://pubmaxxing.com/invite/test", surface: "plan" as const };
    const handoffs: string[] = [];
    let current = true;
    const outcome = await shareNightObject(input, {
      isCurrent: () => current,
      shareNatively: async () => "unavailable",
      nav: { share: async () => { current = false; throw new Error("No sheet"); } },
      openWindow: (url) => handoffs.push(url),
      track: (event) => { handoffs.push(event); },
    });
    expect(handoffs).toEqual([]);
    expect(outcome).toBe("cancelled");
  });

  it("records one content_shared for each share that left, and none for a cancel or a failure", async () => {
    const { shareNightObject } = await import("@/lib/shareSheet");
    const input = { title: "The Lamb", text: "Come to The Lamb.", url: "https://pubmaxxing.com/map?sel=pub-lamb", surface: "summon" as const };
    const events: unknown[][] = [];
    const track = (...args: unknown[]) => { events.push(args); };
    let sheetPayload: unknown;
    await shareNightObject(input, { track, shareNatively: async () => "shared" });
    await shareNightObject(input, { track, shareNatively: async () => "unavailable", nav: { share: async (payload) => { sheetPayload = payload; } } });
    await shareNightObject(input, { track, shareNatively: async () => "unavailable", nav: {}, openWindow: () => ({}) });
    await shareNightObject(input, { track, shareNatively: async () => "cancelled" });
    await shareNightObject(input, { track, shareNatively: async () => "unavailable", nav: {}, openWindow: () => null });
    expect(events).toEqual([
      ["content_shared", { channel: "native", surface: "summon" }],
      ["content_shared", { channel: "native", surface: "summon" }],
      ["content_shared", { channel: "whatsapp", surface: "summon" }],
    ]);
    expect(sheetPayload).not.toHaveProperty("surface");
  });
});
