import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/vibes/offers/route";
import { dealPriceStore } from "@/lib/dealPriceStore";
import type { DealPriceInput } from "@/lib/dealPrice";

vi.mock("@/lib/supabase", async (original) => ({ ...await original<typeof import("@/lib/supabase")>(), isSupabaseConfigured: () => false, requiresSupabaseStore: () => false }));
vi.mock("@/lib/pintDropAuthority.server", () => ({ pintDropAuthorityKey: (_id: string, account: string) => "private-" + account }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/communityPriceActor", () => ({ deriveCommunityPriceActor: () => "reader" }));

const base: DealPriceInput = {
  venueId: "venue-uk-w863500628", drinkCategory: "beer", drink: "Lager", measure: "pint",
  measureLabel: "", priceGbp: 4.5, schedule: { days: [4], start: "16:00", end: "19:00" },
  endDate: null, conditions: "With a meal",
};
const read = (params = "area=Dalston&day=2026-12-17") =>
  GET(new Request("http://localhost/api/vibes/offers?" + params));
const submit = (input: Partial<DealPriceInput>, accountId = "member") =>
  dealPriceStore().submit({ ...base, ...input, accountId });

beforeEach(() => { vi.useFakeTimers().setSystemTime(new Date("2026-12-17T12:00:00Z")); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("requires a known public area and a single day in the next week", async () => {
  for (const params of ["", "day=2026-12-17", "area=all&day=2026-12-17", "area=Dalston&day=2026-12-24",
    "area=Dalston&day=2026-12-17&city=london", "area=Dalston&day=2026-12-17&lat=51"]) {
    expect((await read(params)).status).toBe(400);
  }
});

it("returns only current, local public reports and resolves the real venue", async () => {
  await submit({ priceGbp: 5 }, "other");
  await submit({ drink: "Expired", endDate: "2026-12-16" });
  await submit({ drink: "Wrong day", schedule: { ...base.schedule, days: [1] } });
  const { deal } = await submit({ drink: "Hidden" });
  await dealPriceStore().report(deal.id, "reporter");
  const pending = (await dealPriceStore().review()).find((row) => row.id === deal.id)!;
  await dealPriceStore().moderate(deal.id, true, pending.revision);
  vi.advanceTimersByTime(1000);
  await submit({});
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const result = await response.json();
  expect(result.offers).toHaveLength(1);
  expect(result.offers[0]).toMatchObject({ name: "The Three Compasses", priceGbp: 4.5, conditions: "With a meal" });
  expect(JSON.stringify(result)).not.toMatch(/private-|actor|revision|account|reporter|member|hidden/i);
  expect((await (await read("area=Peckham&day=2026-12-17")).json()).offers).toEqual([]);
});

it("respects overnight hours, inclusive final dates and the report freshness limit", async () => {
  const schedule = { days: [4], start: "22:00", end: "02:00" };
  await submit({ drink: "Night ale", schedule });
  await submit({ drink: "Final night", schedule, endDate: "2026-12-17" });
  const next = await read("city=london&day=2026-12-18");
  expect((await next.json()).offers.map((row: { drink: string }) => row.drink)).toEqual(["Night ale"]);
  vi.setSystemTime(new Date("2027-01-21T12:00:00Z"));
  expect((await (await read("area=Dalston&day=2027-01-21")).json()).offers).toEqual([]);
});

it("clips a final overnight offer to midnight, including only the start minute", async () => {
  const { localSlots } = await import("@/lib/localOffers");
  const now = Date.now();
  const offer = { ...base, name: "Local", lat: 51, lng: 0, reportedAt: new Date(now).toISOString(),
    endDate: "2026-12-17", schedule: { days: [4], start: "22:00", end: "02:00" } };
  expect(localSlots(offer, "2026-12-17", "21:30", now)).toEqual([]);
  expect(localSlots(offer, "2026-12-17", "22:00", now)[0]?.end).toBe("00:00");
  expect(localSlots(offer, "2026-12-18", "00:00", now)).toEqual([]);
  expect(localSlots({ ...offer, endDate: null }, "2026-12-18", "01:30", now)).toHaveLength(1);
  expect(localSlots({ ...offer, endDate: null }, "2026-12-18", "02:00", now)).toEqual([]);
});

it("reports a failure instead of claiming the area has no deals", async () => {
  vi.spyOn(dealPriceStore(), "recentForDay").mockRejectedValueOnce(new Error("private storage detail"));
  const response = await read("to=dalston&day=2026-12-17");
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private storage detail");
});
