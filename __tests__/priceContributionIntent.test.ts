import { describe, expect, it, vi } from "vitest";

import {
  runPriceContributionRequest,
  runPriceContributionReturn,
  safePriceContributionReturnTo,
} from "@/lib/priceContributionIntent";

describe("price contribution return intent", () => {
  it.each([
    "/map?sel=venue-uk-n946889300&contribute=price&next=/account",
    "/map?sel=venue-uk-n946889300&sel=venue-uk-w2&contribute=price",
    "/map?sel=venue-uk-bogus&contribute=price",
    "/map/leeds?sel=venue-uk-w490478213&contribute=price&next=/account",
    "/map/notacity?sel=venue-uk-w490478213&contribute=price",
    "/map?sel=venue-1&contribute=price",
    "//evil.example/map?sel=venue-1&drink=wine&contribute=price",
    "/map/notacity?sel=venue-1&drink=wine&contribute=price",
    "/map?sel=venue-1&drink=beer&contribute=price",
    "/map?sel=venue-1&drink=wine&contribute=price&next=https://evil.example",
    "/map?sel=venue-1&sel=venue-2&drink=wine&contribute=price",
    "/map?sel=venue-1&drink=wine&contribute=price#fragment",
    "/map?sel=venue-1&drink=unknown&contribute=price",
  ])("rejects an unsafe or malformed return: %s", (door) => {
    expect(safePriceContributionReturnTo(door)).toBeNull();
  });

  it("puts the selected venue in the current URL before canonical sign-in", () => {
    const replaceUrl = vi.fn();
    runPriceContributionRequest({
      authConfigured: true, userPresent: false, venueId: "venue-2",
      currentUrl: "https://pubmaxxing.com/map/bristol?drink=wine&sel=venue-1",
      actions: { replaceUrl, showSignIn: () => {}, openForm: () => {} },
    });
    expect(replaceUrl).toHaveBeenCalledWith("/map/bristol?drink=wine&sel=venue-2&contribute=price");
  });

  it("runs the signed-out gate and resumes the same venue after injected sign-in", () => {
    const events: string[] = [];
    let currentUrl =
      "https://pubmaxxing.com/map/bristol?drink=wine&sel=venue-16pnwmm";
    const actions = {
      replaceUrl: (url: string) => {
        currentUrl = `https://pubmaxxing.com${url}`;
        events.push(`url:${url}`);
      },
      showSignIn: () => events.push("sign-in"),
      openForm: () => events.push("form"),
    };

    runPriceContributionRequest({
      authConfigured: true,
      userPresent: false,
      venueId: "venue-16pnwmm",
      currentUrl,
      actions,
    });

    expect(events).toEqual([
      "url:/map/bristol?drink=wine&sel=venue-16pnwmm&contribute=price",
      "sign-in",
    ]);

    events.length = 0;
    runPriceContributionReturn({
      authConfigured: true,
      authLoading: false,
      userPresent: true,
      venueId: "venue-16pnwmm",
      requestedVenueId: null,
      currentUrl,
      actions,
    });

    expect(events).toEqual([
      "url:/map/bristol?drink=wine&sel=venue-16pnwmm",
      "form",
    ]);
  });

  it("abandons a pending contribution rather than moving it to another venue", () => {
    const events: string[] = [];

    runPriceContributionReturn({
      authConfigured: true,
      authLoading: false,
      userPresent: false,
      venueId: "venue-other",
      requestedVenueId: "venue-original",
      currentUrl:
        "https://pubmaxxing.com/map?sel=venue-other&contribute=price",
      actions: {
        replaceUrl: (url) => events.push(`url:${url}`),
        showSignIn: () => events.push("sign-in"),
        openForm: () => events.push("form"),
        abandon: () => events.push("abandon"),
      },
    });

    expect(events).toEqual([
      "url:/map?sel=venue-other",
      "abandon",
    ]);
  });
});
