import { beforeEach, expect, it, vi } from "vitest";

import { buildOutVenueMatchIndex } from "@/lib/out/venueMatch";
import { oneRowPerShow } from "@/lib/vibesListingPresentation";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { __resetWhatsOnListingStore, whatsOnListingStore } from "@/lib/whatsOnListingStore";

const NOW = Date.parse("2026-12-10T19:00:00.000Z");
const AT = "2026-12-10T20:30:00.000Z";

const feeds = vi.hoisted(() => ({ whatsOn: [] as WhatsOnRow[], out: [] as WhatsOnRow[] }));
const DOVE = { id: "venue-the-dove", name: "The Dove", borough: "Hackney", lat: 51.5369, lng: -0.0619 };
const BRISTOL = { lat: 51.4545, lng: -2.5879 };

vi.mock("@/lib/whatsOnStore", () => ({
  loadBaselineWhatsOn: () => [],
  loadWhatsOn: async () => ({ rows: feeds.whatsOn, readStatus: "ready" }),
}));
vi.mock("@/lib/todayListings.server", () => ({ loadTodayOutAnswer: async () => ({ body: { events: feeds.out } }) }));
vi.mock("@/lib/out/venueMatch.server", () => ({
  loadOutVenueMatchIndex: async (city: string) => city === "bristol"
    ? buildOutVenueMatchIndex([{ ...DOVE, id: "venue-bristol-dove", ...BRISTOL }])
    : buildOutVenueMatchIndex([DOVE], undefined, [{ ...DOVE, venueId: DOVE.id, priceGbp: 5, priceSource: "test", priceObservedAt: "2026-12-10T12:00:00Z" }]),
}));
vi.mock("@/lib/venueDetailIndex", () => ({ getVenueDetail: async () => null }));
vi.mock("@/lib/listingRsvpStore", () => ({ canAnswerListing: async () => false }));

const { loadVibesListing } = await import("@/lib/vibesListing.server");

function outRow(partial: Partial<WhatsOnRow>): WhatsOnRow {
  return {
    id: "out-tm-1",
    title: "Live gig",
    placeName: DOVE.name,
    lat: DOVE.lat,
    lng: DOVE.lng,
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
  __resetWhatsOnListingStore();
});

async function store(row: WhatsOnRow) {
  await whatsOnListingStore().replaceKind("music", [row], new Date(NOW).toISOString());
}

it.each([
  ["tomorrow", "2026-12-11T20:30:00.000Z", undefined, NOW],
  ["two nights ahead", "2026-12-12T20:30:00.000Z", undefined, NOW],
  ["six nights ahead", "2026-12-16T20:30:00.000Z", undefined, NOW],
  ["ongoing", "2026-12-08T18:00:00.000Z", "2026-12-09T23:00:00.000Z", Date.parse("2026-12-09T19:00:00.000Z")],
  ["ongoing after midnight", "2026-12-08T18:00:00.000Z", "2026-12-10T03:30:00.000Z", Date.parse("2026-12-10T03:00:00.000Z")],
  ["next evening before the 4am rollover", AT, undefined, Date.parse("2026-12-10T03:59:00.000Z")],
  ["same evening after the 4am rollover", AT, undefined, Date.parse("2026-12-10T04:00:00.000Z")],
])("opens a listing that is %s", async (_case, at, endsAt, now) => {
  await store(outRow({ venueId: "venue-the-dove", startsAt: at, endsAt }));
  expect((await loadVibesListing("out-tm-1", { at }, now))?.row.id).toBe("out-tm-1");
});

it("opens a stored listing at the pub its own city has now, not the id it was stored with", async () => {
  await store(outRow({ venueId: "venue-the-dove", ...BRISTOL }));
  expect((await loadVibesListing("out-tm-1", { at: AT }, NOW))?.row.venueId).toBe("venue-bristol-dove");
});

it("opens a listing that only tonight's live read holds", async () => {
  feeds.out = [outRow({})];
  expect((await loadVibesListing("out-tm-1", { at: AT }, NOW))?.row.venueId).toBe("venue-the-dove");
});

it("opens the live copy when the stored copy of the same show is too old", async () => {
  const checked = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
  await store(outRow({ observedAt: checked(26) }));
  expect(await loadVibesListing("out-tm-1", { at: AT }, NOW)).toBeNull();
  feeds.out = [outRow({ observedAt: checked(0) })];
  expect((await loadVibesListing("out-tm-1", { at: AT }, NOW))?.row.observedAt).toBe(checked(0));
});

it("shows one row only when two sources name the same pub and start", () => {
  const show = (partial: Partial<WhatsOnRow>) => ({ listing: outRow({ venueId: "venue-the-dove", ...partial }) });
  const luma = { label: "Luma", url: "https://lu.ma/1" };
  const gig = show({});
  const sameGig = show({ id: "luma-1", kind: "event", title: "Jazz hour", startsAt: "2026-12-10T20:30:00+00:00", source: luma });
  expect(oneRowPerShow([gig, sameGig])).toEqual([gig]);
  const others = [
    show({ id: "other-room" }),
    show({ id: "no-pub", venueId: undefined, source: luma }),
    show({ id: "later", startsAt: "2026-12-10T22:30:00.000Z", source: luma }),
    show({ id: "quiz", kind: "quiz", source: luma }),
    show({ id: "no-time", startsAt: undefined, startsDate: "2026-12-10", source: luma }),
    show({ id: "match", kind: "event", confidence: "derived", source: luma }),
  ];
  expect(oneRowPerShow([gig, ...others])).toHaveLength(7);
  const otherRoom = show({ id: "other-room", title: "Comedy" });
  expect(oneRowPerShow([sameGig, gig, otherRoom])).toHaveLength(3);
  const sameTitle = show({ id: "luma-2", kind: "event", title: "live GIG", source: luma });
  expect(oneRowPerShow([sameTitle, gig, otherRoom])).toEqual([sameTitle, otherRoom]);
});

it.each([
  ["tonight, for a show this evening", {}, AT, undefined, "/tonight?city=london"],
  ["its own night", {}, "2026-12-11T20:30:00.000Z", undefined, "/tonight?city=london&day=2026-12-11"],
  ["the night the visitor chose", { night: "2026-12-12" }, AT, "2026-12-13T23:00:00.000Z", "/tonight?city=london&day=2026-12-12"],
  ["tonight, when it began earlier", {}, "2026-12-08T18:00:00.000Z", "2026-12-13T23:00:00.000Z", "/tonight?city=london"],
])("goes back to %s", async (_case, choice, at, endsAt, href) => {
  await store(outRow({ startsAt: at, endsAt }));
  expect((await loadVibesListing("out-tm-1", { at, ...choice }, NOW))?.vibesHref).toBe(href);
});

it("goes back to the listing's own city", async () => {
  await store(outRow({ venueId: "venue-the-dove", ...BRISTOL }));
  expect((await loadVibesListing("out-tm-1", { at: AT }, NOW))?.vibesHref).toBe("/tonight?city=bristol");
});

it("does not open an earlier listing that has ended", async () => {
  const at = "2026-12-08T18:00:00.000Z";
  await store(outRow({ venueId: "venue-the-dove", startsAt: at, endsAt: "2026-12-09T23:00:00.000Z" }));
  expect(await loadVibesListing("out-tm-1", { at }, NOW)).toBeNull();
});

it("does not offer a pint before after the event starts", async () => {
  feeds.whatsOn = [outRow({ placeName: "A theatre" })];
  const before = await loadVibesListing("out-tm-1", { at: AT }, NOW);
  const after = await loadVibesListing("out-tm-1", { at: AT }, Date.parse(AT));
  expect(before?.pintBefore?.name).toBe("The Dove");
  expect(after?.pintBefore).toBeNull();
});
