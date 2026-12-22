import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Handler-level coverage for app/api/notifications/route.ts. The route selects
// the in-memory notifications store, pinned deterministically at the
// @/lib/supabase seam (isSupabaseConfigured() === false) — NOT via a NODE_ENV
// stub, which Vite bakes at transform time (a runtime stub is a silent no-op
// under a production build; backend selection reads SUPABASE_*, never NODE_ENV).
// See profileOwnershipRoute / pintDrops for the house pattern.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/venueIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/venueIndex")>();
  return {
    ...actual,
    resolveStoredVenue: async (id: string) => (id === "venue-crown" ? { id, name: "The Crown" } : null),
  };
});

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return { ...actual, callerUserId: async () => authState.userId };
});

import { GET, POST } from "@/app/api/notifications/route";
import { __resetMemoryFollows, followStore } from "@/lib/followStore";
import { __resetMemoryIdentityHandles, identityHandleStore } from "@/lib/identityHandleStore";
import * as pintDrops from "@/lib/pintDrops";
import { __resetMemoryNotifications, memoryNotificationsStore, notificationsStore } from "@/lib/notificationsStore";
import { __resetVenueCorrections, memoryVenueCorrectionsStore } from "@/lib/venueCorrectionsStore";
import { __resetVenueSubmissions, memoryVenueSubmissionStore } from "@/lib/venueSubmissionStore";
import {
  __resetMemoryProfiles,
  __seedMemoryLegacyProfile,
  __seedMemoryOwnedProfile,
  __tombstoneMemoryProfile,
  memoryProfileStore,
} from "@/lib/profileStore";
import { clearSocialMemoryBlocks, setSocialMemoryBlock } from "@/lib/socialBlockMemory";

const URL_BASE = "http://localhost/api/notifications";
const originalSocialLaunch = process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;

function expectNoStore(res: Response): void {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
}

function get(query?: string): Promise<Response> {
  return GET(new Request(query ? `${URL_BASE}?${query}` : URL_BASE));
}
function post(body: unknown): Promise<Response> {
  return POST(new Request(URL_BASE, { method: "POST", body: JSON.stringify(body) }));
}

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  authState.userId = null;
  __resetMemoryNotifications();
  __resetMemoryProfiles();
  __resetMemoryFollows();
  __resetMemoryIdentityHandles();
  clearSocialMemoryBlocks();
  __resetVenueCorrections();
  __resetVenueSubmissions();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (originalSocialLaunch === undefined) {
    delete process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;
  } else {
    process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH = originalSocialLaunch;
  }
});

describe("GET /api/notifications", () => {
  it.each([
    { renamed: false, mutual: false },
    { renamed: false, mutual: true },
    { renamed: true, mutual: false },
    { renamed: true, mutual: true },
  ])("keeps a deleted follower's event without actions ($renamed, $mutual)", async ({ renamed, mutual }) => {
    await memoryProfileStore.createOwned("ken", "user-ken");
    await memoryProfileStore.createOwned("sam", "user-sam");
    await followStore().follow("sam", "ken");
    await notificationsStore().emit({ recipientHandle: "ken", actorHandle: "sam", kind: "follow" });
    if (renamed) expect(await identityHandleStore().rename("user-sam", "sam2")).toMatchObject({ ok: true });
    const handle = renamed ? "sam2" : "sam";
    if (mutual) await followStore().follow("ken", handle);
    authState.userId = "user-ken";

    const before = await (await get("handle=ken")).json();
    expect(before.notifications[0].followRelation).toBe(mutual ? "mates" : "follows_you");
    expect(__tombstoneMemoryProfile(handle)).not.toBeNull();

    const after = await (await get("handle=ken")).json();
    expect(after).toMatchObject({ unread: 1, notifications: [{ actorHandle: handle, kind: "follow" }] });
    expect(after.notifications).toHaveLength(1);
    expect(after.notifications[0]).not.toHaveProperty("followRelation");
    const marked = await (await post({ handle: "ken" })).json();
    expect(marked).toMatchObject({ unread: 0, notifications: [{ actorHandle: handle, read: true }] });
    expect(marked.notifications[0]).not.toHaveProperty("followRelation");
    expect((await followStore().edgesWith("ken", [handle])).followers.has(handle)).toBe(true);
  });

  it.each([true, false])("keeps renamed followers actionable and hides both block directions (%s)", async (incoming) => {
    const ken = await memoryProfileStore.createOwned("ken", "user-ken");
    const sam = await memoryProfileStore.createOwned("sam", "user-sam");
    await followStore().follow("sam", "ken");
    await notificationsStore().emit({ recipientHandle: "ken", actorHandle: "sam", kind: "follow" });
    expect(await identityHandleStore().rename("user-sam", "sam2")).toMatchObject({ ok: true });
    authState.userId = "user-ken";

    const inbox = async () => (await get("handle=ken")).json();
    expect(await inbox()).toMatchObject({ unread: 1, notifications: [{ actorHandle: "sam2", followRelation: "follows_you" }] });

    await followStore().follow("ken", "sam2");
    expect(await inbox()).toMatchObject({ notifications: [{ actorHandle: "sam2", followRelation: "mates" }] });
    expect(await (await post({ handle: "ken" })).json()).toMatchObject({
      unread: 0, notifications: [{ actorHandle: "sam2", followRelation: "mates", read: true }],
    });

    await notificationsStore().emit({ recipientHandle: "ken", actorHandle: "sam2", kind: "follow" });
    const repeated = (await inbox()).notifications;
    expect(repeated).toHaveLength(2);
    expect(repeated.every((item: { actorHandle: string }) => item.actorHandle === "sam2")).toBe(true);
    expect(repeated.filter((item: { followRelation?: string }) => item.followRelation === "mates")).toHaveLength(1);

    await followStore().unfollow("sam2", "ken");
    expect((await inbox()).notifications.every((item: { followRelation?: string }) => item.followRelation === undefined)).toBe(true);

    setSocialMemoryBlock(incoming ? sam.id : ken.id, incoming ? ken.id : sam.id, true);
    expect(await inbox()).toMatchObject({ unread: 0, notifications: [] });
  });

  it("shows the current relationship on the latest follow and hides it across a block", async () => {
    const ken = await memoryProfileStore.createOwned("ken", "user-ken");
    const sam = await memoryProfileStore.createOwned("sam", "user-sam");
    await followStore().follow("sam", "ken");
    await notificationsStore().emit({ recipientHandle: "ken", actorHandle: "sam", kind: "follow" });
    authState.userId = "user-ken";

    const inbox = async () => (await get("handle=ken")).json();
    expect(await inbox()).toMatchObject({ unread: 1, notifications: [{ followRelation: "follows_you" }] });

    await followStore().follow("ken", "sam");
    expect(await inbox()).toMatchObject({ notifications: [{ followRelation: "mates" }] });

    await followStore().unfollow("sam", "ken");
    expect((await inbox()).notifications[0]).not.toHaveProperty("followRelation");

    setSocialMemoryBlock(sam.id, ken.id, true);
    expect(await inbox()).toMatchObject({ unread: 0, notifications: [] });
  });

  it.each(["inbox", "owner", "handle"])("answers an error, not an empty inbox, when the %s read fails", async (part) => {
    await memoryProfileStore.createOwned("ken", "user-ken");
    authState.userId = "user-ken";
    vi.spyOn(console, "error").mockImplementation(() => {});
    if (part === "inbox") vi.spyOn(memoryNotificationsStore, "list").mockRejectedValue(new Error("down"));
    if (part === "owner") vi.spyOn(memoryProfileStore, "getByHandle").mockRejectedValue(new Error("down"));
    if (part === "handle") vi.spyOn(memoryProfileStore, "getHandleByUserId").mockRejectedValue(new Error("down"));

    const response = await get("handle=ken");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ retryable: true });
  });

  it("blocks Social notification reads and marks during emergency rollback", async () => {
    process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH = "0";

    const read = await get("handle=ken");
    const mark = await post({ handle: "ken" });

    expect(read.status).toBe(503);
    expect(mark.status).toBe(503);
    expect(await read.json()).toMatchObject({
      code: "SOCIAL_PREVIEW",
      retryable: false,
    });
    expect(await mark.json()).toMatchObject({
      code: "SOCIAL_PREVIEW",
      retryable: false,
    });
  });

  it("returns an empty inbox for a missing handle (never 500)", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expectNoStore(res);
    expect(await res.json()).toEqual({ notifications: [], unread: 0, mapFixes: [], mapFixesComplete: false });
  });

  it("returns a handle's notifications newest-first with an unread count", async () => {
    __seedMemoryOwnedProfile("ken", "user-ken");
    authState.userId = "user-ken";
    await notificationsStore().emit({ recipientHandle: "ken", actorHandle: "ale", kind: "follow" });
    await notificationsStore().emit({
      recipientHandle: "ken",
      actorHandle: "sam",
      kind: "comment",
      subjectRef: "d1",
    });
    const res = await get("handle=ken");
    expectNoStore(res);
    const body = (await res.json()) as { notifications: unknown[]; unread: number };
    expect(body.notifications).toHaveLength(2);
    expect(body.unread).toBe(2);
  });

  it("tells the owner about their own accepted pub and fixed note, and nobody else's", async () => {
    __seedMemoryOwnedProfile("ken", "user-ken");
    __seedMemoryOwnedProfile("sam", "user-sam");
    const now = Date.now();
    const submission = (ownerUserId: string, name: string) => ({
      ownerUserId,
      name,
      address: "1 Example Street, London",
      postcode: "",
      latitude: null,
      longitude: null,
      website: "",
      menuUrl: "",
      openingHours: "",
      note: "",
      prices: [],
    });
    const kens = await memoryVenueSubmissionStore.create(submission("user-ken", "The Missing Crown"), now - 3_000);
    const declined = await memoryVenueSubmissionStore.create(submission("user-ken", "Not A Pub"), now - 3_000);
    const sams = await memoryVenueSubmissionStore.create(submission("user-sam", "Sam's Local"), now - 3_000);
    if (kens.status !== "created" || declined.status !== "created" || sams.status !== "created") {
      throw new Error("seed submissions were refused");
    }
    await memoryVenueSubmissionStore.decide(kens.submission.id, { status: "accepted", note: null }, now - 2_000);
    await memoryVenueSubmissionStore.decide(declined.submission.id, { status: "declined", note: null }, now - 2_000);
    await memoryVenueSubmissionStore.decide(sams.submission.id, { status: "accepted", note: null }, now - 2_000);
    const note = await memoryVenueCorrectionsStore.create(
      { venueId: "venue-crown", kind: "hours", note: "", ownerUserId: "user-ken" },
      now - 3_000,
    );
    await memoryVenueCorrectionsStore.decide(note.id, "resolved", "admin", now - 1_000);

    authState.userId = "user-ken";
    const body = (await (await get("handle=ken")).json()) as { mapFixes: unknown[] };

    expect(body.mapFixes).toEqual([
      expect.objectContaining({ kind: "fact_fixed", pubName: "The Crown", venueId: "venue-crown" }),
      expect.objectContaining({ kind: "pub_accepted", pubName: "The Missing Crown", venueId: null }),
    ]);
  });

  it("returns all old decisions, including the oldest reports resolved last", async () => {
    __seedMemoryOwnedProfile("ken", "user-ken");
    authState.userId = "user-ken";
    const suggestions: string[] = [];
    const corrections: string[] = [];
    const old = Date.now() - 90 * 24 * 60 * 60 * 1_000;
    for (let index = 0; index < 106; index += 1) {
      const submission = await memoryVenueSubmissionStore.create({
        ownerUserId: "user-ken", name: `Pub ${index}`, address: "1 Example Street, London",
        postcode: "", latitude: null, longitude: null, website: "", menuUrl: "",
        openingHours: "", note: "", prices: [],
      }, old + index);
      if (submission.status !== "created") throw new Error("expected submission");
      suggestions.push(submission.submission.id);
      const correction = await memoryVenueCorrectionsStore.create(
        { venueId: "venue-crown", kind: "hours", note: "", ownerUserId: "user-ken" }, old + index,
      );
      corrections.push(correction.id);
      if (index > 0) {
        await memoryVenueSubmissionStore.decide(submission.submission.id, { status: "accepted", note: null }, old + 1_000 + index);
        await memoryVenueCorrectionsStore.decide(correction.id, "resolved", "admin", old + 1_000 + index);
      }
    }
    await memoryVenueSubmissionStore.decide(suggestions[0]!, { status: "accepted", note: null }, old + 9_000);
    await memoryVenueCorrectionsStore.decide(corrections[0]!, "resolved", "admin", old + 8_000);
    const body = await (await get("handle=ken")).json();
    expect(body.mapFixesComplete).toBe(true);
    expect(body.mapFixes).toHaveLength(212);
    expect(body.mapFixes.slice(0, 2).map((outcome: { id: string }) => outcome.id))
      .toEqual([`pub:${suggestions[0]}`, `fix:${corrections[0]}`]);
    expect(new Set(body.mapFixes.map((outcome: { id: string }) => outcome.id)))
      .toEqual(new Set([...suggestions.map((id) => `pub:${id}`), ...corrections.map((id) => `fix:${id}`)]));
    __seedMemoryOwnedProfile("sam", "user-sam");
    authState.userId = "user-sam";
    expect(await (await get("handle=sam")).json()).toMatchObject({ mapFixes: [], mapFixesComplete: true });
  });

  it.each(["submissions", "corrections"] as const)("preserves incomplete reads until %s recover", async (failedStore) => {
    __seedMemoryOwnedProfile("ken", "user-ken");
    authState.userId = "user-ken";
    const correction = await memoryVenueCorrectionsStore.create(
      { venueId: "venue-crown", kind: "hours", note: "", ownerUserId: "user-ken" }, 1_000,
    );
    await memoryVenueCorrectionsStore.decide(correction.id, "resolved", "admin", 2_000);
    const failed = failedStore === "corrections"
      ? vi.spyOn(memoryVenueCorrectionsStore, "listResolvedForOwner")
        .mockResolvedValueOnce({ status: "degraded", corrections: [] })
      : vi.spyOn(memoryVenueSubmissionStore, "listAcceptedForOwner")
        .mockResolvedValueOnce({ status: "degraded", submissions: [] });
    expect(await (await get("handle=ken")).json()).toMatchObject({ mapFixesComplete: false });
    failed.mockRestore();
    expect(await (await get("handle=ken")).json()).toMatchObject({
      mapFixes: [expect.objectContaining({ id: `fix:${correction.id}` })], mapFixesComplete: true,
    });
  });

  it("refuses a stranger the same way for an owned handle, an unowned handle and a tombstone", async () => {
    __seedMemoryOwnedProfile("sam", "user-sam");
    __seedMemoryLegacyProfile("quietfox");
    __seedMemoryOwnedProfile("departed", "user-departed");
    __tombstoneMemoryProfile("departed");
    for (const handle of ["sam", "quietfox", "departed"]) {
      await notificationsStore().emit({
        recipientHandle: handle,
        actorHandle: "ale",
        kind: "follow",
      });
    }

    async function refusal(handle: string): Promise<{ status: number; body: unknown }> {
      authState.userId = "user-stranger";
      const res = await get(`handle=${handle}`);
      return { status: res.status, body: await res.json() };
    }

    const owned = await refusal("sam");
    const unowned = await refusal("quietfox");
    const tombstoned = await refusal("departed");

    expect(owned.status).toBe(403);
    expect(unowned).toEqual(owned);
    expect(tombstoned).toEqual(owned);

    async function markRefusal(handle: string): Promise<{ status: number; body: unknown }> {
      authState.userId = "user-stranger";
      const res = await post({ handle });
      return { status: res.status, body: await res.json() };
    }

    const markedOwned = await markRefusal("sam");
    expect(markedOwned.status).toBe(403);
    expect(await markRefusal("quietfox")).toEqual(markedOwned);
    expect(await markRefusal("departed")).toEqual(markedOwned);
  });
});

describe("POST /api/notifications — mark read", () => {
  it("limits the address before reading a request", async () => {
    const limit = vi.spyOn(pintDrops, "isLimited").mockResolvedValueOnce(true);
    const request = new Request(URL_BASE, { method: "POST", body: "{" });
    try { expect((await POST(request)).status).toBe(429); expect(request.bodyUsed).toBe(false); }
    finally { limit.mockRestore(); }
  });
  it("rejects an oversized request", async () => {
    expect((await post({ handle: "x".repeat(65536) })).status).toBe(413);
  });
  it("400s a body with no handle", async () => {
    const res = await post({});
    expect(res.status).toBe(400);
  });

  it("marks all a handle's notifications read", async () => {
    __seedMemoryOwnedProfile("ken", "user-ken");
    authState.userId = "user-ken";
    await notificationsStore().emit({ recipientHandle: "ken", actorHandle: "ale", kind: "follow" });
    const res = await post({ handle: "ken" });
    expect(res.status).toBe(200);
    expectNoStore(res);
    const body = (await res.json()) as { unread: number };
    expect(body.unread).toBe(0);
  });

  it("400s a malformed JSON body", async () => {
    const res = await POST(new Request(URL_BASE, { method: "POST", body: "{not json" }));
    expect(res.status).toBe(400);
  });
});
