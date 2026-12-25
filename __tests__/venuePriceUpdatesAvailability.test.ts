import { afterEach, expect, it, vi } from "vitest";
import * as bundle from "@/lib/ukPriceBundle.server";
import { venuePriceUpdatesFor, resetVenuePriceUpdatesForTests } from "@/lib/priceUpdates.server";
afterEach(() => { vi.restoreAllMocks(); resetVenuePriceUpdatesForTests(); });
it("keeps an unavailable bundle distinct from an empty per-venue menu", async () => {
  vi.spyOn(bundle, "ukPriceBundleRowsByVenue").mockResolvedValue({ status: "unavailable", byVenue: new Map() });
  expect(await venuePriceUpdatesFor(["venue-ege2qq"])).toBeNull();
});
