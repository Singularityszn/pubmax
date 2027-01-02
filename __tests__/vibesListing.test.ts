import { beforeEach, expect, it, vi } from "vitest";

import { oneRowPerShow } from "@/lib/vibesListingPresentation";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { __resetWhatsOnListingStore, whatsOnListingStore } from "@/lib/whatsOnListingStore";

const NOW = Date.parse("2026-12-10T19:00:00.000Z");
const AT = "2026-12-10T20:30:00.000Z";

const feeds = vi.hoisted(() => ({ whatsOn: [] as WhatsOnRow[], out: [] as WhatsOnRow[], outDay: "today" }));

vi.mock("@/lib/whatsOnStore", () => ({
  loadWhatsOn: async () => ({ rows: feeds.whatsOn, readStatus: "ready" }),
}));
vi.mock("@/lib/out/loadOut", () => ({
  buildOutResponse: async ({ day }: { day: string }) => ({ status: "ready", events: day === feeds.outDay ? feeds.out : [] }),
}));
vi.mock("@/lib/out/venueMatch.server", () => ({ loadOutVenueMatchIndex: async () => null }));
vi.mock("@/lib/venueDetailIndex", () => ({ getVenueDetail: async () => null }));
vi.mock("@/lib/listingRsvpStore", () => ({ canAnswerListing: async () => false }));

const { loadVibesListing } = await import("@/lib/vibesListing.server");

function outRow(partial: Partial<WhatsOnRow>): WhatsOnRow {
  return {
    id: "out-tm-1",
    title: "Live gig",
    placeName: "Camden",
    kind: "music",
    startsAt: AT,
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: new Date(NOW).toISOString(),
    confidence: "listed",
    ...partial,
  };
}

beforeEach(() => {
  feeds.whatsOn = [];
  feeds.out = [];
  feeds.outDay = "today";
});

it.each([
  ["tomorrow", "tomorrow", "2026-12-11T20:30:00.000Z", undefined, NOW],
  ["two nights ahead", "2026-12-12", "2026-12-12T20:30:00.000Z", undefined, NOW],
  ["six nights ahead", "2026-12-16", "2026-12-16T20:30:00.000Z", undefined, NOW],
  ["ongoing", "today", "2026-12-08T18:00:00.000Z", "2026-12-09T23:00:00.000Z", Date.parse("2026-12-09T19:00:00.000Z")],
  ["ongoing after midnight", "today", "2026-12-08T18:00:00.000Z", "2026-12-10T03:30:00.000Z", Date.parse("2026-12-10T03:00:00.000Z")],
  ["next evening before the 4am rollover", "tomorrow", AT, undefined, Date.parse("2026-12-10T03:59:00.000Z")],
  ["same evening after the 4am rollover", "today", AT, undefined, Date.parse("2026-12-10T04:00:00.000Z")],
])("opens a listing that is %s", async (_case, day, at, endsAt, now) => {
  feeds.outDay = day;
  feeds.out = [outRow({ venueId: "venue-the-dove", startsAt: at, endsAt })];
  expect((await loadVibesListing("out-tm-1", { at }, now))?.row.id).toBe("out-tm-1");
});

it("opens a listing in another city from the store", async () => {
  const at = "2026-12-13T20:30:00.000Z";
  await whatsOnListingStore().replaceKind("music", [outRow({ id: "bristol-1", startsAt: at, lat: 51.4545, lng: -2.5879 })], new Date(NOW).toISOString());
  const listing = await loadVibesListing("bristol-1", { at }, NOW);
  expect(listing?.row.id).toBe("bristol-1");
  expect(listing?.vibesHref).toBe("/tonight?city=bristol&day=2026-12-13");
  __resetWhatsOnListingStore();
});

it("shows one row for a show that two sources list", () => {
  const ticketmaster = outRow({ title: "The Jazz Hour", placeName: "The Jazz Cafe", observedAt: "2026-12-10T10:00:00Z" });
  const luma = outRow({ id: "luma-1", kind: "event", title: "Jazz hour", placeName: "Jazz Cafe", venueId: "venue-jazz", startsAt: "2026-12-10T20:30:00+00:00", observedAt: "2026-12-10T09:00:00Z", source: { label: "Luma", url: "https://lu.ma/1" } });
  expect(oneRowPerShow([ticketmaster, luma])).toEqual([luma]);
  const others = [
    outRow({ id: "late", title: "The Jazz Hour", placeName: "The Jazz Cafe", startsAt: "2026-12-10T22:30:00.000Z" }),
    outRow({ id: "elsewhere", title: "The Jazz Hour", placeName: "Ronnie Scott's" }),
    outRow({ id: "upstairs", title: "Comedy upstairs", placeName: "The Jazz Cafe" }),
  ];
  expect(oneRowPerShow([ticketmaster, ...others])).toHaveLength(4);
});

it("does not open an earlier listing that has ended", async () => {
  const at = "2026-12-08T18:00:00.000Z";
  feeds.out = [outRow({ venueId: "venue-the-dove", startsAt: at, endsAt: "2026-12-09T23:00:00.000Z" })];
  expect(await loadVibesListing("out-tm-1", { at }, NOW)).toBeNull();
});

it("does not offer a pint before after the event starts", async () => {
  feeds.whatsOn = [outRow({ pintBefore: { venueId: "venue-the-dove", name: "The Dove", walkMinutes: 5, priceGbp: 5, priceSource: "test", priceObservedAt: "2026-12-10T12:00:00Z" } })];
  const before = await loadVibesListing("out-tm-1", { at: AT }, NOW);
  const after = await loadVibesListing("out-tm-1", { at: AT }, Date.parse(AT));
  expect(before?.pintBefore?.name).toBe("The Dove");
  expect(after?.pintBefore).toBeNull();
});
