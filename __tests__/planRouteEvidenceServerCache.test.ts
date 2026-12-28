import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PINT_DATASET_TEST_NOW } from "@/__tests__/helpers/pintDatasetClock";

const readFileMock = vi.hoisted(() => vi.fn());

vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return { ...actual, promises: { ...actual.promises, readFile: readFileMock } };
});

const ICE_WHARF = {
  id: "venue-17u2i1w",
  name: "The Ice Wharf - JD Wetherspoon",
  area: "Camden",
  lat: 51.5404,
  lng: -0.145649,
};

describe("plan price evidence cache", () => {
  beforeEach(() => {
    vi.resetModules();
    readFileMock.mockReset();
  });

  afterEach(() => {
    vi.resetModules();
  });

  it("retries the price index after a transient read failure", async () => {
    const actualFs = await vi.importActual<typeof import("fs")>("fs");
    readFileMock.mockRejectedValueOnce(new Error("transient read failure"));
    readFileMock.mockImplementation(actualFs.promises.readFile);

    const { planPriceEvidenceForVenues } = await import("@/lib/planRouteEvidence.server");
    const now = PINT_DATASET_TEST_NOW;

    const afterFailure = await planPriceEvidenceForVenues([ICE_WHARF], now);
    expect(afterFailure.get(ICE_WHARF.id)).toMatchObject({
      pence: null,
      confidenceState: "unknown",
    });

    const afterRetry = await planPriceEvidenceForVenues([ICE_WHARF], now);
    expect(afterRetry.get(ICE_WHARF.id)).toMatchObject({
      pence: 220,
      source: { label: "Pintchecker", url: "https://pintchecker.co.uk/venue/2450" },
    });
    expect(readFileMock).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight read between concurrent cold callers", async () => {
    const actualFs = await vi.importActual<typeof import("fs")>("fs");
    readFileMock.mockImplementation(actualFs.promises.readFile);

    const { planPriceEvidenceForVenues } = await import("@/lib/planRouteEvidence.server");
    const now = PINT_DATASET_TEST_NOW;

    const results = await Promise.all([
      planPriceEvidenceForVenues([ICE_WHARF], now),
      planPriceEvidenceForVenues([ICE_WHARF], now),
      planPriceEvidenceForVenues([ICE_WHARF], now),
    ]);
    for (const result of results) {
      expect(result.get(ICE_WHARF.id)).toMatchObject({ pence: 220 });
    }
    expect(readFileMock).toHaveBeenCalledTimes(1);
  });
});
