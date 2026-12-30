import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/venue/[id]/drinks/route";
import { publicPriceReadLimit } from "@/lib/publicPriceReadLimit";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

vi.mock("@/lib/publicPriceReadLimit", () => ({ publicPriceReadLimit: vi.fn(() => null) }));
vi.mock("@/lib/ukPriceBundle.server", () => ({ ukPriceBundleRowsFor: vi.fn() }));

const venue = "venue-osm-w217876210";
function read(id = venue, search = "") {
  const url = "https://pubmaxxing.com/api/venue/" + encodeURIComponent(id) + "/drinks" + search;
  return GET(new Request(url), { params: Promise.resolve({ id }) });
}

const example: UkPriceBundleRow = {
  venueId: venue, sourceUrl: "https://mountainbeakstreet.com/menu/mountain-wine-list.pdf",
  name: "Mountain", publisher: "mountainbeakstreet.com", priceGbp: 97, category: "wine",
  menuOnly: true, standing: "listed", lane: "site-harvest", observedAt: "2026-12-28T17:50:59.875Z",
  basis: null, sampleSize: null, drinkLabel: "Leclerc Briant NV Reserve Extra Brut",
  servingSize: "Not stated", restaurantSection: "Sparkling Wine - Champagne",
  restaurantTerms: "The food menu lists a discretionary 12.5% service charge.",
};

it("returns one page from one restaurant, excluding aliases and rows without reviewed menu status", async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ ...example, drinkLabel: "Cuvée " + i }));
  const result = { status: "ready", rows: [
    { ...example, venueId: "venue-osm-n123" }, { ...example, menuOnly: undefined }, ...rows,
  ] } as const;
  vi.mocked(ukPriceBundleRowsFor).mockResolvedValue({ status: result.status, rows: [...result.rows] });
  const reply = await read();
  expect(reply.headers.get("Cache-Control")).toBe("no-store");
  const page = await reply.json();
  expect(page.total).toBe(21);
  expect(page.items).toHaveLength(20);
  expect(page.items[0]).toEqual({
    name: "Cuvée 0", pricePence: 9700, size: null, section: example.restaurantSection,
    note: example.restaurantTerms, read: "2026-12-28",
  });
  expect((await (await read(venue, "?page=2")).json()).items.map((i: { name: string }) => i.name)).toEqual(["Cuvée 20"]);
  const match = await (await read(venue, "?q=cuvee+20")).json();
  expect(match.items).toHaveLength(1);
  expect(match.items[0].name).toBe("Cuvée 20");
  expect(match.matches).toBe(1);
  expect(match.total).toBe(21);
  expect((await (await read(venue, "?q=unknown")).json()).items).toEqual([]);
});

it("refuses lists or bulk parameters and applies the shared limit before any read", async () => {
  vi.mocked(ukPriceBundleRowsFor).mockClear();
  for (const [id, query] of [
    ["all", ""], ["venue-uk-w217876210", ""], ["venue-osm-n0", ""], [venue + ",venue-osm-n1", ""],
    [venue, "?all=true"], [venue, "?page=0"], [venue, "?q=a&q=b"], [venue, "?q=" + "a".repeat(81)],
    [venue, "?page=2&page=1"], [venue, "?page=-1"], [venue, "?page=1e3"],
  ]) {
    const response = await read(id, query);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_REQUEST");
  }
  const limited = new Response(null, { status: 429 });
  vi.mocked(publicPriceReadLimit).mockReturnValueOnce(limited);
  expect(await read()).toBe(limited);
  expect(ukPriceBundleRowsFor).not.toHaveBeenCalled();
});

it("distinguishes a missing menu from a failed read", async () => {
  vi.mocked(ukPriceBundleRowsFor).mockResolvedValueOnce({ status: "ready", rows: [] });
  expect(await (await read()).json()).toEqual({ total: 0, matches: 0, items: [] });
  vi.mocked(ukPriceBundleRowsFor).mockResolvedValueOnce({ status: "unavailable", rows: [] });
  const response = await read();
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ retryable: true, code: "UNAVAILABLE" });
});
