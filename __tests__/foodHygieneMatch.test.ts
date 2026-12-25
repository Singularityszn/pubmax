import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HYGIENE_CACHE_MAX_ENTRIES,
  hygieneCacheSize,
  matchEstablishment,
  resetHygieneCache,
  resolveHygieneRating,
} from "@/lib/foodHygiene";

const PUB = {
  FHRSID: 1026539,
  BusinessName: "The Arnos Arms",
  BusinessType: "Pub/bar/nightclub",
  PostCode: "N11 1AN",
  RatingValue: "5",
  RatingDate: "2025-06-05T00:00:00",
  SchemeType: "FHRS",
  LocalAuthorityName: "Enfield",
};
const CAFE = {
  FHRSID: 1714531,
  BusinessName: "Costa Coffee",
  BusinessType: "Restaurant/Cafe/Canteen",
  PostCode: "N11 1AN",
  RatingValue: "4",
  RatingDate: "2025-07-11T00:00:00",
  SchemeType: "FHRS",
  LocalAuthorityName: "Enfield",
};

describe("matchEstablishment", () => {
  it("matches the right pub in a shared postcode", () => {
    const match = matchEstablishment("The Arnos Arms", [CAFE, PUB]);
    expect(match?.fhrsid).toBe(1026539);
    expect(match?.ratingValue).toBe(5);
    expect(match?.businessName).toBe("The Arnos Arms");
    expect(match?.localAuthority).toBe("Enfield");
  });
  it("returns null when no candidate clears the fuzzy threshold", () => {
    expect(matchEstablishment("The Kings Head", [CAFE, PUB])).toBeNull();
  });
  it("prefers a pub over a similarly named cafe on a near-tie", () => {
    const cafeVariant = { ...CAFE, BusinessName: "Arnos Arms Cafe" };
    const match = matchEstablishment("Arnos Arms", [cafeVariant, PUB]);
    expect(match?.fhrsid).toBe(PUB.FHRSID);
  });
});

describe("resolveHygieneRating", () => {
  beforeEach(() => resetHygieneCache());
  afterEach(() => vi.restoreAllMocks());

  function jsonResponse(establishments: unknown[]): Response {
    return new Response(JSON.stringify({ establishments }), { status: 200 });
  }

  it("resolves a rating and sends the x-api-version header", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse([CAFE, PUB]));
    const rating = await resolveHygieneRating(
      "The Arnos Arms",
      "338 Bowes Road, London, N11 1AN",
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(rating?.ratingValue).toBe(5);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toContain("N11%201AN");
    expect(init.headers).toMatchObject({ "x-api-version": "2" });
  });

  it("holds the per-instance cache to a ceiling, however many names arrive", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse([PUB]));
    const opts = { fetchImpl: fetchImpl as unknown as typeof fetch };
    for (let i = 0; i < HYGIENE_CACHE_MAX_ENTRIES + 25; i += 1) {
      await resolveHygieneRating(`Made Up Name ${i}`, "N11 1AN", opts);
    }
    expect(hygieneCacheSize()).toBe(HYGIENE_CACHE_MAX_ENTRIES);
    // The newest entry survives, so a re-open stays free.
    const calls = fetchImpl.mock.calls.length;
    await resolveHygieneRating(`Made Up Name ${HYGIENE_CACHE_MAX_ENTRIES + 24}`, "N11 1AN", opts);
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
  });
});
