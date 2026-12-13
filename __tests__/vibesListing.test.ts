import { beforeEach, expect, it, vi } from "vitest";

import type { WhatsOnRow } from "@/lib/whatsOn";

const NOW = Date.parse("2026-12-10T19:00:00.000Z");
const AT = "2026-12-10T20:30:00.000Z";

const feeds = vi.hoisted(() => ({ whatsOn: [] as WhatsOnRow[], out: [] as WhatsOnRow[] }));

vi.mock("@/lib/whatsOnStore", () => ({
  loadWhatsOn: async () => ({ rows: feeds.whatsOn, readStatus: "ready" }),
}));
vi.mock("@/lib/out/loadOut", () => ({
  buildOutResponse: async () => ({ status: "ready", events: feeds.out }),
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
});

it("opens a pub-matched Out-only listing that Vibes shows", async () => {
  feeds.out = [outRow({ venueId: "venue-the-dove" })];
  const listing = await loadVibesListing("out-tm-1", { at: AT }, NOW);
  expect(listing?.row.id).toBe("out-tm-1");
  expect(listing?.source).not.toBeNull();
});

it("fails closed for an Out listing that Vibes does not show", async () => {
  feeds.out = [outRow({})];
  expect(await loadVibesListing("out-tm-1", { at: AT }, NOW)).toBeNull();
});

it("does not offer a pint before after the event starts", async () => {
  feeds.whatsOn = [outRow({ pintBefore: { venueId: "venue-the-dove", name: "The Dove", walkMinutes: 5, priceGbp: 5, priceSource: "test", priceObservedAt: "2026-12-10T12:00:00Z" } })];
  const before = await loadVibesListing("out-tm-1", { at: AT }, NOW);
  const after = await loadVibesListing("out-tm-1", { at: AT }, Date.parse(AT));
  expect(before?.pintBefore?.name).toBe("The Dove");
  expect(after?.pintBefore).toBeNull();
});
