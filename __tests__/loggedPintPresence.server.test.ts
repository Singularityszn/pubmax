import { beforeEach, expect, it, vi } from "vitest";

import type { CommunityPrice } from "@/lib/communityPrice";

const sources = vi.hoisted(() => ({ drops: vi.fn(), community: vi.fn() }));
vi.mock("@/lib/publicPintDropPrices.server", () => ({ heldPricedDropsByVenue: sources.drops }));
vi.mock("@/lib/communityPriceStore", () => ({ readCommunityPriceCategoryIndex: sources.community }));

import { readLoggedPintVenueIds } from "@/lib/loggedPintPresence.server";

const drop = (id: string, handle: string, priceGbp: number) => ({
  id, venueId: "pub", handle, authorityKey: handle, drink: "Lager", priceGbp, measure: "pint", passedDownNote: "", era: "",
  provenance: "contributor", status: "visible", visibility: "public", createdAt: new Date(Date.now() - 60_000).toISOString(),
});
const report = (fields: Partial<CommunityPrice> = {}): CommunityPrice => ({
  venueId: "pub", drinkCategory: "beer", priceGbp: 5.1, submittedAt: Date.now() - 60_000, source: "community", ...fields,
});

beforeEach(() => {
  sources.drops.mockResolvedValue(new Map());
  sources.community.mockResolvedValue({ prices: [], degraded: false });
});

it("lets an estimate stand beside a price that nobody has confirmed", async () => {
  sources.drops.mockResolvedValue(new Map([["pub", [drop("a", "ann", 5.1)]]]));
  sources.community.mockResolvedValue({ prices: [report()], degraded: false });
  expect(await readLoggedPintVenueIds(["pub"])).toEqual(new Set());
  sources.drops.mockResolvedValue(new Map([["pub", [drop("a", "ann", 4.2), drop("b", "bob", 7.3)]]]));
  expect(await readLoggedPintVenueIds(["pub"])).toEqual(new Set());
});

it.each([
  ["two drinkers agree", () => sources.drops.mockResolvedValue(new Map([["pub", [drop("a", "ann", 5.1), drop("b", "bob", 5.1)]]]))],
  ["a signed-in drinker reports a pint", () => sources.community.mockResolvedValue({ prices: [report({ accountVerified: true })], degraded: false })],
])("replaces the estimate when %s", async (_name, arrange) => {
  arrange();
  expect(await readLoggedPintVenueIds(["pub"])).toEqual(new Set(["pub"]));
});

it("rejects when a read failed, so nothing claims that no price exists", async () => {
  sources.community.mockResolvedValue({ prices: [], degraded: true });
  await expect(readLoggedPintVenueIds(["pub"])).rejects.toThrow("unavailable");
  sources.community.mockResolvedValue({ prices: [], degraded: false });
  sources.drops.mockRejectedValue(new Error("Pint Drops unanswered"));
  await expect(readLoggedPintVenueIds(["pub"])).rejects.toThrow("unanswered");
});
