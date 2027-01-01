import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/venue/[id]/history/route";
import { priceHistoryForVenue } from "@/lib/priceHistory.server";
import { publicPriceReadLimit } from "@/lib/publicPriceReadLimit";

vi.mock("@/lib/publicPriceReadLimit", () => ({ publicPriceReadLimit: vi.fn(() => null) }));

function read(id: string, query = "") {
  const url = "https://pubmaxxing.com/api/venue/" + encodeURIComponent(id) + "/history" + query;
  return GET(new Request(url), { params: Promise.resolve({ id }) });
}

it("reads only the selected venue's published history and never sends a shared cache entry", async () => {
  const id = "venue-qk6ti7";
  const response = await read(id);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body = await response.json();
  expect(body).toEqual({ observations: priceHistoryForVenue(id) });
  expect(body.observations.length).toBeGreaterThan(0);
  expect(await (await read("venue-nohistory")).json()).toEqual({ observations: [] });
});

it.each(["venue-uk-w488084613", "venue-ie-n9186780832"])("accepts a national map selection without history at %s", async (id) => {
  const response = await read(id);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ observations: [] });
});

it("does not accept a list of venues or a parameter that broadens the request", async () => {
  for (const [id, query] of [["venue-a,venue-b", ""], ["venue-uk-", ""], ["venue-ie-n0", ""], ["all", ""], ["venue-a", "?venueId=venue-b"]]) {
    const response = await read(id!, query);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_REQUEST" });
  }
});

it("keeps an earlier menu scoped to its branch, day and printed servings", async () => {
  const query = "?menu=2026-12-26&q=guinness";
  const response = await read("venue-1dyrfr0", query);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body = await response.json();
  expect(body).toMatchObject({
    date: "2026-12-26", total: 3, items: [
      { name: "Guinness", measure: "Pint", pence: 380 },
      { name: "Guinness", measure: "Half pint", pence: 190 },
      { name: "Guinness 0.0 - Alcohol free", measure: "Can · 538ml", pence: 288 },
    ],
  });
  expect(body).not.toHaveProperty("observations");
  expect(JSON.stringify(body)).not.toMatch(/receipt|sha256|pintchecker|https?:/i);
  expect((await read("venue-uk-n523836688", query)).status).toBe(404);
  expect((await read("venue-1dyrfr0", "?menu=2026-12-27")).status).toBe(404);
});

it.each([
  ["n11309104133", "2026-06-09", 326],
  ["n12572476255", "2026-01-07", 53],
] as const)("serves the same earlier menu through the verified London and national links for %s", async (ref, day, count) => {
  const query = "?menu=" + day + "&page=2";
  const national = await read("venue-uk-" + ref, query);
  const london = await read("venue-osm-" + ref, query);
  expect(national.status).toBe(200);
  expect(london.status).toBe(200);
  expect(london.headers.get("cache-control")).toBe("no-store");
  const page = await london.json();
  expect(page).toEqual(await national.json());
  expect(page.items).toHaveLength(20);
  expect(page.total).toBe(count);
  expect((await read("venue-osm-n11203543194", "?menu=2026-03-18")).status).toBe(404);
});

it("returns the whole old deal separately and dates the later reading when a drink changed", async () => {
  const offers = await read("venue-1dyrfr0", "?menu=2026-12-26&view=offers&q=katy");
  expect(offers.status).toBe(200);
  expect((await offers.json()).items).toEqual([
    { name: "Thatchers Katy", measure: "500ml", offer: "Any 2 for £6.60" },
  ]);
  const changed = await read("venue-mcr-1i5dod4", "?menu=2026-12-26&view=changes&q=1664+biere");
  expect(await changed.json()).toMatchObject({
    items: [
      { measure: "Pint", pence: 410, later: { date: "2026-12-27", pence: 460 } },
      { measure: "Half pint", pence: 205, later: { date: "2026-12-27", pence: 300 } },
    ],
  });
});

it("limits archived reads to one page and rejects ambiguous or bulk requests", async () => {
  const id = "venue-1dyrfr0";
  const query = "?menu=2026-12-18";
  const first = await read(id, query);
  expect(first.status).toBe(200);
  const body = await first.json();
  expect(body.items).toHaveLength(20);
  expect(body.total).toBeGreaterThan(20);
  expect((await (await read(id, query + "&page=2")).json()).items).not.toEqual(body.items);
  for (const suffix of ["&menu=2026-12-26", "&venueId=other", "&page=0", "&page=1&page=2", "&view=all", "&q=" + "a".repeat(81)]) {
    expect((await read(id, query + suffix)).status).toBe(400);
  }
  const limited = new Response(null, { status: 429 });
  vi.mocked(publicPriceReadLimit).mockReturnValueOnce(limited);
  expect(await read(id, query)).toBe(limited);
});

it("keeps one equivalent single and its printed offer without combining different sizes", async () => {
  const id = "venue-1dyrfr0";
  const path = "?menu=2026-12-26&q=flavar+strawberry";
  const drinks = await (await read(id, path)).json();
  expect(drinks.items).toEqual([
    { name: "Flävar strawberry & lime", measure: "Single · 25ml", pence: 291 },
    { name: "Flävar strawberry & lime", measure: "Double", pence: 441 },
  ]);
  const deals = await (await read(id, path + "&view=offers")).json();
  expect(deals.items).toEqual([
    { name: "Flävar strawberry & lime", measure: "Single · 25ml", offer: "Any 4 for £5" },
  ]);
});

it("preserves the printed bundle total even when two matching singles cost less", async () => {
  const response = await read("venue-1dyrfr0", "?menu=2026-12-26&view=offers&q=kopparberg+mango");
  expect((await response.json()).items).toEqual([
    { name: "Kopparberg Mango", measure: "500ml", offer: "Any 2 for £6.60", separatePence: 620 },
  ]);
});

it("distinguishes equal volumes and prices when the original strengths differ", async () => {
  const response = await read("venue-uk-w305890365", "?menu=2026-12-26&q=flavarbomb");
  const items = (await response.json()).items;
  expect(items).toHaveLength(2);
  expect(items).toEqual(expect.arrayContaining([
    { name: "Flävarbomb", measure: "25ml · 21.0% ABV", pence: 410 },
    { name: "Flävarbomb", measure: "Single · 25ml · 25.0% ABV", pence: 410 },
  ]));
});

it("keeps the printed wine strengths separate in the price changes and the offer", async () => {
  const id = "venue-mcr-1i5dod4";
  const path = "?menu=2026-12-26&q=coldwater+chardonnay";
  const changed = (await (await read(id, path + "&view=changes")).json()).items;
  for (const strength of ["12.0%", "12.5%"]) {
    expect(changed).toContainEqual(expect.objectContaining({
      measure: `125ml glass · ${strength} ABV`, pence: 225, later: { date: "2026-12-27", pence: 250 },
    }));
  }
  expect((await (await read(id, path + "&view=offers")).json()).items).toMatchObject([
    { measure: "125ml glass · 12.0% ABV", offer: "Any 2 for £6.60", separatePence: 450 },
  ]);
});

it("applies the public price read budget before reading a history", async () => {
  const limited = new Response(null, { status: 429 });
  vi.mocked(publicPriceReadLimit).mockReturnValueOnce(limited);
  expect(await read("venue-qk6ti7")).toBe(limited);
});
