import { describe, expect, it } from "vitest";

import {
  buildPintDropShareText,
  buildPlanInviteShareText,
  buildVenueShareText,
  planInviteSpendBandFromListedPrices,
} from "@/lib/shareArtifacts";

describe("buildPlanInviteShareText", () => {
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
  it.each([null, undefined, 0, -1, Number.NaN])(
    "omits the price for dishonest/unknown value %s",
    (priceGbp) => {
      expect(buildPintDropShareText({ venueName: "The Test Tavern", priceGbp })).toBe(
        "Logged a pint at The Test Tavern. Logged on PUBMAXX.",
      );
    },
  );
});

describe("buildVenueShareText", () => {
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

  it("stays honest with no price", () => {
    expect(buildVenueShareText({ name: "The Red Lion" })).toBe(
      "The Red Lion, on the PUBMAXX map.",
    );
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
});
