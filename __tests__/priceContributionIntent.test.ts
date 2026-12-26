import { describe, expect, it, vi } from "vitest";

import {
  hasPriceContributionIntent,
  runPriceContributionRequest,
  runPriceContributionReturn,
  withPriceContributionIntent,
  withoutPriceContributionIntent,
  priceContributionSignInReturnTo,
  safePriceContributionReturnTo,
} from "@/lib/priceContributionIntent";

describe("price contribution return intent", () => {
  it.each([
    ["/map", "venue-uk-n946889300", ""],
    ["/map", "venue-ie-w294962764", ""],
    ["/map", "venue-uk-n946889300", "&drink=beer"],
    ["/map/leeds", "venue-uk-w490478213", ""],
    ["/map/leeds", "venue-uk-w490478213", "&drink=beer"],
  ])("returns to the national pub after sign-in on %s?sel=%s%s", (map, id, drink) => {
    const door = `${map}?sel=${id}&contribute=price`;
    const url = `https://pubmaxxing.com${door}${drink}&at=53.81698,-1.63111`;
    expect(priceContributionSignInReturnTo(url, id)).toBe(door);
    expect(safePriceContributionReturnTo(door)).toBe(door);
  });

  it.each(["wine", "gin", "soft-drink"])("builds a validated return for %s", (drink) => {
    const door = `/map/bristol?sel=venue-bri-1ft7fge&drink=${drink}&contribute=price`;
    expect(priceContributionSignInReturnTo(`https://pubmaxxing.com/map/bristol?drink=${drink}&sel=old&extra=1`, "venue-bri-1ft7fge")).toBe(door);
    expect(safePriceContributionReturnTo(door)).toBe(door);
  });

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

  it("adds the price intent without losing the selected venue or fragment", () => {
    expect(
      withPriceContributionIntent(
        "https://pubmaxxing.com/map?sel=venue-16pnwmm#sheet",
      ),
    ).toBe("/map?sel=venue-16pnwmm&contribute=price#sheet");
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

  it("consumes only the price intent after sign-in", () => {
    expect(
      withoutPriceContributionIntent(
        "https://pubmaxxing.com/map?sel=venue-16pnwmm&contribute=price&lens=beer",
      ),
    ).toBe("/map?sel=venue-16pnwmm&lens=beer");
  });

  it("recognises only the closed price intent", () => {
    expect(
      hasPriceContributionIntent(
        "https://pubmaxxing.com/map?sel=venue-16pnwmm&contribute=price",
      ),
    ).toBe(true);
    expect(
      hasPriceContributionIntent(
        "https://pubmaxxing.com/map?sel=venue-16pnwmm&contribute=drop",
      ),
    ).toBe(false);
    expect(hasPriceContributionIntent("not a URL")).toBe(false);
  });

  it("leaves malformed input alone when adding or removing intent", () => {
    expect(withPriceContributionIntent("not a URL")).toBe("not a URL");
    expect(withoutPriceContributionIntent("not a URL")).toBe("not a URL");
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

  it("does not reopen a sign-in gate already shown for the same venue", () => {
    const events: string[] = [];

    runPriceContributionReturn({
      authConfigured: true,
      authLoading: false,
      userPresent: false,
      venueId: "venue-16pnwmm",
      requestedVenueId: "venue-16pnwmm",
      currentUrl:
        "https://pubmaxxing.com/map?sel=venue-16pnwmm&contribute=price",
      actions: {
        replaceUrl: (url) => events.push(`url:${url}`),
        showSignIn: () => events.push("sign-in"),
        openForm: () => events.push("form"),
      },
    });

    expect(events).toEqual([]);
  });

  it("does not reopen a request without its URL intent", () => {
    const openForm = vi.fn();
    runPriceContributionReturn({
      authConfigured: true, authLoading: false, userPresent: true,
      venueId: "venue-1", requestedVenueId: null,
      currentUrl: "https://pubmaxxing.com/map?sel=venue-1&drink=wine",
      actions: { replaceUrl: () => {}, showSignIn: () => {}, openForm },
    });
    expect(openForm).not.toHaveBeenCalled();
  });
});
