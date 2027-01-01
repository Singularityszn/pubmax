import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/profileStore", () => ({ profileStore: () => ({ getHandleByUserId: async () => "verified-guest" }) }));
vi.mock("@/lib/supabase", async (importOriginal) => ({ ...(await importOriginal<object>()), isSupabaseConfigured: () => false }));

import { __resetMemoryPlans, __setMemoryPlanOwnerUserId, planStore, rotateInviteToken } from "@/lib/planStore";
import { __resetMemoryRsvps, rsvpStore } from "@/lib/planInviteRsvpStore";
import { inviteRsvpSubmitterHash } from "@/lib/planInviteRsvpAccount.server";
import { nextVibesNight, liveVibesNight, vibesDay, vibesWhen } from "@/lib/vibes";
import { readVibesNights } from "@/lib/vibesNights.server";
import * as planCovers from "@/lib/planCoverStore";
import { memoryPlans } from "@/lib/planMemory.server";
import * as plans from "@/lib/planStore";
import * as presentation from "@/lib/planPresentationStore";

const NOW = Date.parse("2026-12-10T14:00:00Z");
const HOST = "00000000-0000-4000-8000-000000000001";
const GUEST = "00000000-0000-4000-8000-000000000002";
const STRANGER = "00000000-0000-4000-8000-000000000003";
const MATE = "00000000-0000-4000-8000-000000000004";

async function plan(startTime = "2026-12-10T19:00:00Z") {
  const created = await planStore().create({ title: "Soho pub crawl", creatorName: "host", startTime,
    stops: [{ venueId: "venue-harp", venueName: "The Harp" }] });
  if (!created.ok) throw new Error("Plan fixture failed");
  __setMemoryPlanOwnerUserId(created.plan.plan.id, HOST);
  return created.plan.plan.id;
}

beforeEach(() => { __resetMemoryPlans(); __resetMemoryRsvps(); });
afterEach(() => vi.restoreAllMocks());

describe("Vibes account nights", () => {
  it("keeps late starts in Tonight but dates the invitation by the London calendar", () => {
    const beforeMidnight = Date.parse("2027-07-02T22:30:00Z");
    const start = "2027-07-02T23:42:00Z";
    expect(vibesDay(start, beforeMidnight).label).toBe("Tonight");
    expect(vibesWhen(start, beforeMidnight)).toMatch(/^Sat 3 Jul,/);
    expect(vibesWhen(start, Date.parse("2027-07-02T23:30:00Z"))).toMatch(/^Today,/);
  });

  it("shows an account's own hosted night and does not reveal it to a stranger", async () => {
    const id = await plan();
    expect(await readVibesNights(HOST, false, NOW)).toMatchObject([{ id, status: "hosting", venueName: "The Harp" }]);
    expect(await readVibesNights(STRANGER, false, NOW)).toEqual([]);
  });

  it("keeps a Maybe reply without a member seat and removes a declined reply", async () => {
    const id = await plan();
    const hash = inviteRsvpSubmitterHash(GUEST);
    await rsvpStore().upsert(id, hash, "guest", "maybe", undefined, GUEST);
    expect(await readVibesNights(GUEST, false, NOW)).toMatchObject([{ id, status: "maybe" }]);
    await rsvpStore().upsert(id, hash, "guest", "declined", undefined, GUEST);
    expect(await readVibesNights(GUEST, false, NOW)).toEqual([]);
  });

  it("keeps a reply-only night after invite rotation without disclosing its new token, route, crew or private cover", async () => {
    const id = await plan();
    await rsvpStore().upsert(id, inviteRsvpSubmitterHash(GUEST), "guest", "maybe", undefined, GUEST);
    await rsvpStore().upsert(id, inviteRsvpSubmitterHash(MATE), "mate", "going", undefined, MATE);
    const hidden = { venueId: null, venueName: null, mates: [], inviteToken: null, coverUrl: null };
    expect(await readVibesNights(GUEST, false, NOW)).toEqual([expect.objectContaining({ id, status: "maybe", ...hidden })]);
    const rotated = await rotateInviteToken(id);
    expect(rotated.ok).toBe(true);
    const cover = vi.spyOn(planCovers, "readPlanCover").mockResolvedValue({ ok: true, available: true, canEdit: false, coverId: "private-cover" });
    const rows = await readVibesNights(GUEST, false, NOW);
    expect(rows).toEqual([expect.objectContaining({ id, status: "maybe", ...hidden })]);
    expect(JSON.stringify(rows)).not.toMatch(/venue-harp|The Harp|verified-guest/);
    expect(cover).not.toHaveBeenCalled();
    if (rotated.ok) expect(JSON.stringify(rows)).not.toContain(rotated.inviteToken);
    if (rotated.ok) expect(await readVibesNights(HOST, false, NOW)).toMatchObject([{ inviteToken: rotated.inviteToken, coverUrl: expect.stringContaining("&invite="),
      venueId: "venue-harp", venueName: "The Harp", mates: ["verified-guest"] }]);
  });

  it("includes a Going member once and separates past nights", async () => {
    const id = await plan();
    await rsvpStore().upsert(id, inviteRsvpSubmitterHash(GUEST), "guest", "going", undefined, GUEST);
    expect(await readVibesNights(GUEST, false, NOW)).toMatchObject([{ id, status: "going", venueId: "venue-harp", venueName: "The Harp", inviteToken: expect.any(String) }]);
    await planStore().join(id, "someone-else");
    expect(await readVibesNights(HOST, false, NOW)).toMatchObject([{ id, mates: ["verified-guest"] }]);
    expect(await readVibesNights(GUEST, true, NOW)).toEqual([]);
    expect(await readVibesNights(GUEST, true, NOW + 2 * 86_400_000)).toMatchObject([{ id }]);
  });

  it("reads in full only the nights that can be in the asked period, and never drops one it cannot date", async () => {
    const [tonight, ended, undated] = [await plan(), await plan("2026-12-03T19:00:00Z"), await plan()];
    memoryPlans.get(undated)!.plan.startTime = "undated";
    const read = vi.spyOn(plans, "planStateResult");
    const readIds = () => new Set(read.mock.calls.map(([id]) => id));
    const upcoming = await readVibesNights(HOST, false, NOW);
    expect(new Set(upcoming.map((night) => night.id))).toEqual(new Set([tonight, undated]));
    expect(readIds()).toEqual(new Set([tonight, undated]));
    read.mockClear();
    expect(await readVibesNights(HOST, true, NOW)).toMatchObject([{ id: ended }]);
    expect(readIds()).toEqual(new Set([ended, undated]));
  });
});

/** A Plan as Save plan leaves it, with check-ins and skips through the same store. */
async function lockedPlan(startTime: string, names = ["Harp", "Rose", "Bell"]) {
  const created = await planStore().create({ title: "Soho pub crawl", creatorName: "host", startTime,
    stops: names.map(name => ({ venueId: `venue-${name.toLowerCase()}`, venueName: `The ${name}` })) });
  if (!created.ok) throw new Error("Plan fixture failed");
  const { plan: { id }, stops } = created.plan;
  __setMemoryPlanOwnerUserId(id, HOST);
  expect(await planStore().update(id, created.memberToken, { status: "ready" })).toMatchObject({ ok: true, plan: { plan: { status: "ready" } } });
  const act = async (type: "arrived" | "skipped", index: number) => {
    const stop = stops[index]!;
    expect(await planStore().addAction(id, created.memberToken, { type, stopPosition: stop.position, venueId: stop.venueId,
      expectedRouteRevision: 1, idempotencyKey: crypto.randomUUID() })).toMatchObject({ ok: true });
  };
  return { id, act };
}

it("shows a saved night as live from an hour before, with no check-in, and lets an unfinished one give way", async () => {
  const afternoon = await lockedPlan("2026-12-10T13:00:00Z");
  const { id } = await lockedPlan("2026-12-10T20:00:00Z");
  await rsvpStore().upsert(id, inviteRsvpSubmitterHash(GUEST), "guest", "maybe", undefined, GUEST);
  const at = (time: string) => Date.parse(`2026-12-10T${time}:00Z`);
  const upcoming = await readVibesNights(HOST, false, at("19:30"));
  const night = upcoming.find(row => row.id === id)!;
  expect(night).toMatchObject({ destination: "night", nextStop: { venueId: "venue-harp", venueName: "The Harp" } });
  expect(["18:30", "19:30"].map(time => liveVibesNight(night, at(time)))).toEqual([false, true]);
  expect(liveVibesNight(night, at("19:30") + 24 * 3_600_000)).toBe(false);
  expect(["18:30", "19:30"].map(time => nextVibesNight(upcoming, at(time))?.id)).toEqual([afternoon.id, id]);
  expect((await readVibesNights(GUEST, false, at("19:30")))[0]).not.toHaveProperty("destination");
  memoryPlans.get(id)!.plan.status = "completed";
  expect(await readVibesNights(HOST, true, at("19:30"))).toMatchObject([{ id, destination: "recap" }]);
  expect((await readVibesNights(GUEST, true, at("19:30")))[0]).not.toHaveProperty("destination");
});

it("offers the plan page's next stop and never reveals a hidden route or a reply-only guest’s stop", async () => {
  const { id, act } = await lockedPlan("2026-12-10T14:00:00Z");
  await rsvpStore().upsert(id, inviteRsvpSubmitterHash(GUEST), "guest", "maybe", undefined, GUEST);
  await rsvpStore().upsert(id, inviteRsvpSubmitterHash(MATE), "mate", "going", undefined, MATE);
  const current = async (user = HOST) => (await readVibesNights(user, false, NOW))[0];
  const setting = vi.spyOn(presentation, "mysteryPlanIds").mockResolvedValue(new Set([id]));
  expect(await current()).toMatchObject({ nextStop: { venueId: "venue-harp" } });
  await act("arrived", 1);
  expect(await current()).toMatchObject({ nextStop: { venueId: "venue-harp" } });
  await act("skipped", 0);
  expect(await current()).not.toHaveProperty("nextStop");
  setting.mockResolvedValueOnce(null);
  expect(await current()).not.toHaveProperty("nextStop");
  setting.mockRestore();
  expect(await current()).toMatchObject({ nextStop: { venueId: "venue-bell", venueName: "The Bell" } });
  expect(await current(MATE)).toMatchObject({ nextStop: { venueId: "venue-bell" } });
  expect(await current(GUEST)).not.toHaveProperty("nextStop");
  await act("arrived", 2);
  expect(await current()).not.toHaveProperty("nextStop");
});
