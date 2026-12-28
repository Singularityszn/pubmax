import { expect, it, vi } from "vitest";
import { createHostedSession } from "@/lib/hostedSession.server";
import { FEATURED_OPEN_TABLE_SELECTION } from "@/lib/featuredOpenTableSelection";
import { createHostedVenue } from "@/lib/hostedVenue.server";
import { TABLE_REQUESTS_LIVE, transitionTableRequestDelivery, validateTableRequest, type OperatorTableRequest } from "@/lib/tableRequests";
import type { VenueAreasRead } from "@/lib/venueAreas";

vi.mock("server-only", () => ({}));
const preview = vi.hoisted(() => vi.fn());
vi.mock("@/lib/openCrawlShareCard.server", () => ({ loadOpenCrawlPublicPreview: preview }));
vi.mock("@/lib/venueIndex", () => ({
  lookupCanonicalVenue: async (id: string) => ({ status: "found", canonicalId: id, slimVenue: { kind: "pub" } }),
}));
vi.mock("@/lib/venueDetailArtifact.server", () => ({ lookupPricedVenue: async () => null }));

const start = Date.parse("2027-01-08T19:00:00Z");
const hour = 3_600_000;
const area = { id: "snug", name: "Snug", seats: 8, state: "free", revision: 1, stateAt: new Date(start - hour).toISOString() } as const;
const inventory: VenueAreasRead = { status: "ready", areas: [area, { ...area, id: "back", name: "Back" }] };
const hold = { type: "hold", areaId: "snug" } as const;
const accept = { type: "accepted" } as const;
const cancel = { type: "cancelled" } as const;

function setup() {
  let now = start - hour;
  const existing: OperatorTableRequest[] = [];
  const venue = createHostedVenue("venue-1yd70c7", () => ({ inventory, existing }), () => now);
  const validated = validateTableRequest({
    venueId: "venue-1yd70c7", partySize: 6, date: "2027-01-08", time: "19:00",
    name: "Fixture", contact: { kind: "email", value: "guest@example.org" },
  }, "synthetic", now);
  if (!validated.ok) throw new Error(validated.error);
  const pending = transitionTableRequestDelivery({ delivery: "resolving", revision: 0, deliveredAt: null }, "begin_send", 0, now);
  const sent = transitionTableRequestDelivery(pending, "confirm_sent", 1, now);
  const request = { ...validated.fields, id: "one", ...sent, fixture: null };
  return { venue, request, pending, existing, clock: () => now, at: (time: number) => { now = time; } };
}

it("keeps live requests off and reconciles a lost response against the original attempt", () => {
  expect(TABLE_REQUESTS_LIVE).toBe(false);
  const { venue, request, pending } = setup();
  expect(venue.submit({ ...request, delivery: "not_sent" }, start)).toBeNull();
  expect(venue.submit({ ...request, ...pending }, start)?.status).toBe("pending");
  expect(venue.apply("one", 0, accept)).toBeNull();
  expect(venue.submit(request, start)?.status).toBe("sent");
  expect(venue.submit({ ...request, partySize: 8 }, start)).toBeNull();
  expect(venue.apply("one", 1, hold)?.status).toBe("held");
  const result = venue.apply("one", 2, accept);
  expect(result).toMatchObject({ status: "accepted", revision: 3 });
  expect(venue.submit(request, start)).toEqual(result);
  expect(JSON.stringify(result)).not.toMatch(/Fixture|example.org|synthetic/);
  expect(venue.apply("one", 3, cancel)?.status).toBe("cancelled");
  expect(venue.apply("one", 3, accept)).toBeNull();
  expect(venue.apply("one", 4, accept)).toBeNull();
  expect(venue.submit(request, start)?.status).toBe("cancelled");
});

it("holds a whole group once, moves it atomically and releases it on expiry or decline", () => {
  const { venue, request, at } = setup();
  venue.submit(request, start - 100);
  venue.submit({ ...request, id: "two", time: "20:00" }, start);
  expect(venue.apply("one", 0, hold)?.status).toBe("held");
  expect(venue.apply("two", 0, hold)).toBeNull();
  expect(venue.remaining("snug", start, start + hour)).toBe(2);
  expect(venue.apply("one", 1, { ...hold, partySize: 8 })?.partySize).toBe(8);
  expect(venue.remaining("snug", start, start + hour)).toBe(0);
  expect(venue.apply("one", 2, { ...hold, areaId: "back" })?.areaId).toBe("back");
  expect(venue.apply("two", 0, hold)?.status).toBe("held");
  expect(venue.apply("one", 3, hold)).toBeNull();
  expect(venue.remaining("back", start, start + hour)).toBe(0);
  at(start - 100);
  expect(venue.apply("one", 3, accept)).toBeNull();
  expect(venue.read("one")?.status).toBe("expired");
  expect(venue.remaining("back", start, start + hour)).toBe(8);
  expect(venue.apply("two", 1, { type: "declined" })?.status).toBe("declined");
  expect(venue.remaining("snug", start + hour, start + 2 * hour)).toBe(8);
});

it("shares the existing pub floor with match fixtures and counts peak concurrent occupancy", () => {
  const { venue, request, existing, at } = setup();
  const row: OperatorTableRequest = {
    ...request, createdAt: new Date(start - hour).toISOString(), outcome: "accepted", areaId: "snug",
    partySize: 4, fixture: "Fixture", id: "existing",
  };
  existing.push(row, { ...row, id: "later", time: "22:00", fixture: null });
  expect(venue.remaining("snug", start, start + 5 * hour)).toBe(4);
  venue.submit({ ...request, time: "21:30" }, start);
  expect(venue.apply("one", 0, hold)).toBeNull();
  row.outcome = "missed";
  expect(venue.remaining("snug", start, start + 3 * hour)).toBe(8);
  expect(venue.apply("one", 0, hold)).toBeNull();
  existing.pop();
  venue.apply("one", 0, hold);
  venue.apply("one", 1, accept);
  expect(venue.remaining("snug", start + 3 * hour, start + 4 * hour)).toBe(2);
  at(start + 4.5 * hour);
  expect(venue.read("one")?.status).toBe("expired");
  expect(venue.remaining("snug", start + 5 * hour, start + 6 * hour)).toBe(8);
});

const selection = { crewId: "crew-1", startsAt: new Date(start).toISOString(), hostHandle: "host", meetingVenueId: "venue-1yd70c7" };
const revealAt = start - hour / 2;

function sessionFixture() {
  const floor = setup();
  const { venue, request, clock } = floor;
  const assignment = { requestId: request.id, venueId: request.venueId, venue, revealAt, meetingName: "The Lamb" };
  const session = createHostedSession({
    crewId: selection.crewId, startsAt: selection.startsAt, phase: "planning", visibility: "open", occupiedPlaces: 1,
    owner: { memberId: "h", handle: selection.hostHandle },
    members: [{ memberId: "h", handle: "host", role: "owner", joinedAt: "2027-01-01" }],
    admission: { capacity: 8, acceptsRequests: true },
  }, {
    partyLimit: 5, offerMs: 60000, clock, questions: [],
    door: { opensAt: selection.startsAt, closesAt: new Date(start + 2 * hour).toISOString() },
  }, () => assignment);
  venue.submit(request, start);
  venue.apply(request.id, 0, hold);
  return { ...floor, ...session, assignment };
}

it("keeps a held table private and checks the current venue before each reveal or approval", () => {
  const { venue, night, reveal, at, assignment } = sessionFixture();
  expect(reveal("h").status).toBe("unavailable");
  expect(night.act("a", { type: "register", size: 1 })).toBe("full");
  venue.apply("one", 1, accept);
  expect(night.act("a", { type: "register", size: 1 })).toBe("pending");
  night.act("b", { type: "register", size: 1 });
  expect(night.act("h", { type: "approve", id: "a" })).toBe("confirmed");
  expect(reveal("a")).toEqual({ status: "scheduled", revealAt });
  expect(reveal("b").status).toBe("unavailable");
  at(revealAt);
  expect(reveal("a")).toMatchObject({ status: "revealed", meetingName: "The Lamb", hostHandle: "host" });
  assignment.venueId = "venue-b";
  expect(reveal("a").status).toBe("unavailable");
  assignment.venueId = selection.meetingVenueId;
  venue.apply("one", 2, cancel);
  expect(reveal("a")).toEqual({ status: "unavailable", help: "contact-host" });
  expect(night.act("h", { type: "approve", id: "b" })).toBe("full");
  expect(night.guest("a")?.codes).toEqual([]);
});

it("requires the exact approved public night and hides the card during embargo, cancellation or sell-out", async () => {
  const { venue, night, featured, at } = sessionFixture();
  preview.mockResolvedValue({
    ok: true, meetingVenueId: selection.meetingVenueId, singleStopVenueId: selection.meetingVenueId,
    card: { ...selection, meetingPubName: "The Lamb", placesLeft: 7 },
  });
  expect(FEATURED_OPEN_TABLE_SELECTION).toBeNull();
  expect(await featured(null)).toEqual({ status: "not-configured" });
  venue.apply("one", 1, accept);
  expect(await featured(selection)).toEqual({ status: "missing" });
  expect(preview).not.toHaveBeenCalled();
  at(revealAt);
  expect(await featured(selection)).toMatchObject({ status: "upcoming", table: { placesLine: null } });
  expect(await featured({ ...selection, hostHandle: "another" })).toEqual({ status: "missing" });
  expect(await featured({ ...selection, startsAt: new Date(start + hour).toISOString() })).toEqual({ status: "missing" });
  expect(night.act("a", { type: "register", size: 5 })).toBe("pending");
  expect(night.act("h", { type: "approve", id: "a" })).toBe("confirmed");
  expect(night.form().remaining).toBe(0);
  expect(await featured(selection)).toEqual({ status: "missing" });
  night.act("a", { type: "withdraw" });
  const read = featured(selection);
  night.act("h", { type: "cancel" });
  expect(await read).toEqual({ status: "missing" });
  expect(venue.remaining("snug", start, start + hour)).toBe(8);
});

it("suspends the reveal when the operator moves the same request to another area", () => {
  const { venue, request, reveal, at, existing } = sessionFixture();
  venue.apply("one", 1, accept);
  at(revealAt);
  const row: OperatorTableRequest = {
    ...request, createdAt: new Date(start - hour).toISOString(), outcome: "accepted", areaId: "snug",
  };
  existing.push(row);
  expect(venue.remaining("snug", start, start + hour)).toBe(2);
  expect(reveal("h").status).toBe("revealed");
  row.areaId = "back";
  expect(reveal("h").status).toBe("unavailable");
  expect(venue.remaining("snug", start, start + hour)).toBe(8);
  expect(venue.remaining("back", start, start + hour)).toBe(2);
});
