import { describe, expect, it } from "vitest";

import { isUnderFivePintPrice, matchesPriceAlert } from "@/lib/priceAlert";
import {
  consumePriceAlertReturnIntent,
  priceAlertSignInReturnTo,
  safePriceAlertReturnTo,
} from "@/lib/priceAlertIntent";

describe("price alerts", () => {
  const alert = { area: "camden", thresholdPence: 500, enabled: true };
  const price = { pricePence: 450, lat: 51.539, lng: -0.143 };

  it("matches a price below the threshold in the chosen area", () => {
    expect(matchesPriceAlert(alert, price)).toBe(true);
  });

  it("does not match equal prices, other areas, or disabled alerts", () => {
    expect(matchesPriceAlert(alert, { ...price, pricePence: 500 })).toBe(false);
    expect(matchesPriceAlert(alert, { ...price, pricePence: 550 })).toBe(false);
    expect(matchesPriceAlert(alert, { ...price, lat: 51.46, lng: -0.138 })).toBe(false);
    expect(matchesPriceAlert({ ...alert, enabled: false }, price)).toBe(false);
  });

  it("excludes a report outside an estimated ten minute walk from the area centre", () => {
    expect(matchesPriceAlert(alert, { ...price, lat: 51.552 })).toBe(false);
  });

  it("fails closed for invalid areas, prices and locations", () => {
    expect(matchesPriceAlert({ ...alert, area: "unknown" }, price)).toBe(false);
    expect(matchesPriceAlert({ ...alert, thresholdPence: 475 }, price)).toBe(false);
    expect(matchesPriceAlert(alert, { ...price, pricePence: 0 })).toBe(false);
    expect(matchesPriceAlert(alert, { ...price, lat: Number.NaN })).toBe(false);
  });

  it("offers only pint prices that display below £5", () => {
    expect(isUnderFivePintPrice(4.99)).toBe(true);
    expect(isUnderFivePintPrice(5)).toBe(false);
    expect(isUnderFivePintPrice(5.01)).toBe(false);
    expect(isUnderFivePintPrice(0)).toBe(false);
    expect(isUnderFivePintPrice(Number.NaN)).toBe(false);
  });

  it("returns from sign-in to the selected London pub and area", () => {
    const returnTo = priceAlertSignInReturnTo("venue-11wwbzz", "camden");
    expect(returnTo).toBe("/map?sel=venue-11wwbzz&priceAlert=1&priceAlertArea=camden");
    expect(consumePriceAlertReturnIntent(new URL(returnTo!, "https://pubmax.invalid").search, "venue-11wwbzz", "london"))
      .toEqual({ area: "camden", search: "sel=venue-11wwbzz" });
  });

  it("returns to map alerts without inventing a selected pub or accepting extra parameters", () => {
    const door = "/map?priceAlert=1&priceAlertArea=camden";
    expect(priceAlertSignInReturnTo(null, "camden")).toBe(door);
    expect(safePriceAlertReturnTo(door)).toBe(door);
    for (const suffix of ["&sel=", "&next=/profile", "&priceAlertArea=camden", "&priceAlert=1", "#other"]) {
      expect(safePriceAlertReturnTo(door + suffix)).toBeNull();
    }
    expect(safePriceAlertReturnTo("/map?priceAlert=1&priceAlertArea=unknown")).toBeNull();
  });

  it("keeps only a complete selected-pub and London-area return through account claiming", () => {
    const door = priceAlertSignInReturnTo("venue-11wwbzz", "camden")!;
    expect(safePriceAlertReturnTo(door)).toBe(door);
    expect(safePriceAlertReturnTo("/map?sel=venue-11wwbzz&priceAlert=1")).toBeNull();
    expect(safePriceAlertReturnTo("/map?sel=venue-11wwbzz&priceAlert=1&priceAlertArea=unknown-area")).toBeNull();
    expect(safePriceAlertReturnTo(`${door}&next=https://evil.test`)).toBeNull();
    expect(safePriceAlertReturnTo(`${door}&sel=venue-11wwbzz`)).toBeNull();
  });

  it.each(["", "unknown-area"])("discards a missing or invalid returned area: %s", (area) => {
    const params = new URLSearchParams({ sel: "venue-11wwbzz", priceAlert: "1" });
    if (area) params.set("priceAlertArea", area);
    expect(consumePriceAlertReturnIntent(params.toString(), "venue-11wwbzz", "london"))
      .toEqual({ area: null, search: "sel=venue-11wwbzz" });
  });

  it("rejects another pub, another city and invalid sign-in return values", () => {
    const returnTo = priceAlertSignInReturnTo("venue-11wwbzz", "camden")!;
    const search = new URL(returnTo, "https://pubmax.invalid").search;
    expect(consumePriceAlertReturnIntent(search, "venue-elsewhere", "london")).toBeNull();
    expect(consumePriceAlertReturnIntent(search, "venue-11wwbzz", "bristol")).toBeNull();
    expect(priceAlertSignInReturnTo("//example.com", "camden")).toBeNull();
    expect(priceAlertSignInReturnTo("venue-11wwbzz", "unknown-area")).toBeNull();
  });
});
