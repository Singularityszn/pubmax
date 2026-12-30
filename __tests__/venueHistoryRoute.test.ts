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

it("applies the public price read budget before reading a history", async () => {
  const limited = new Response(null, { status: 429 });
  vi.mocked(publicPriceReadLimit).mockReturnValueOnce(limited);
  expect(await read("venue-qk6ti7")).toBe(limited);
});
