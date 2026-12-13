import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/profileStore", () => ({ profileStore: () => ({ getHandleByUserId: async () => "verified-guest" }) }));
vi.mock("@/lib/supabase", async (importOriginal) => ({ ...(await importOriginal<object>()), isSupabaseConfigured: () => false }));

import { __resetMemoryPlans, __setMemoryPlanOwnerUserId, planStore, rotateInviteToken } from "@/lib/planStore";
import { __resetMemoryRsvps, rsvpStore } from "@/lib/planInviteRsvpStore";
import { inviteRsvpSubmitterHash } from "@/lib/planInviteRsvpAccount.server";
import { readVibesNights } from "@/lib/vibesNights.server";
import { vibesListingHref } from "@/lib/vibesHref";
import * as planCovers from "@/lib/planCoverStore";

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
});

it("links the exact listing occurrence without inventing a start", () => {
  expect(vibesListingHref({ listingId: "quiz/one", startsAt: "2026-12-10T19:00:00Z" }))
    .toBe("/tonight/listing/quiz%2Fone?at=2026-12-10T19%3A00%3A00Z");
  expect(vibesListingHref({ listingId: "quiz/one", startsDate: "2026-12-10" }))
    .toBe("/tonight/listing/quiz%2Fone?on=2026-12-10");
  expect(vibesListingHref({ listingId: "quiz/one" })).toBeNull();
});
