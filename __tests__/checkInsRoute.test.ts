import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Two Vercel-vs-local seams to pin (both would otherwise pass locally, fail on
// Vercel — the classic green-local/red-Vercel trap):
//
// 1. assertServerEnv() runs at module scope (the house pattern shared by 40+
//    certified routes). On Vercel vitest reads as production without test-scoped
//    Supabase vars, so the import throws "FATAL: Supabase is not configured".
//    Mock serverEnv to a no-op — the guard every sibling route test uses.
//
// 2. The route's storage guard `requiresSupabaseStore() && !isSupabaseConfigured()`
//    503s when requiresSupabaseStore() is true (it is on Vercel: VERCEL_ENV===
//    "production", and deleting SUPABASE_URL does NOT flip it) while
//    isSupabaseConfigured() is false — so every POST 503s and reads return [].
//    Pin the @/lib/supabase seam so BOTH read false: isSupabaseConfigured() false
//    selects the memory store, and requiresSupabaseStore() false disarms the 503
//    guard. This is the design-doc house pattern for write-route tests (see
//    pushTokensRoute.test.ts). hashIp/clientIp/hashActor pass through via ...actual.
//
// 3. The "Your lot" read answers only a verified Social reader (signed in, a
//    claimed handle, the adult check passed, not suspended), as GET
//    /api/presence does. The follow graph, profiles and block list are the real
//    memory stores; only the Social access gate is held.
const routeState = vi.hoisted(() => ({ access: null as unknown }));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});
vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: async () => routeState.access,
}));
vi.mock("@/lib/authServer", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authServer")>(),
  callerUserId: async (request: Request) => {
    const match = /^Bearer fixture-(.+)$/.exec(request.headers.get("authorization") ?? "");
    return match ? `user-${match[1]}` : null;
  },
}));

import { DELETE, GET, POST, PUT } from "@/app/api/check-ins/route";
import { POST as message } from "@/app/api/messages/route";
import { __resetMemoryMessages, memoryMessagesStore } from "@/lib/messagesStore";
import { __resetMemoryAvailability } from "@/lib/friendAvailabilityMemory";
import type { NormalizedCheckInInput } from "@/lib/checkIn";
import { __resetMemoryCheckIns, checkInStore } from "@/lib/checkInStore";
import { __resetMemoryFollows, followStore } from "@/lib/followStore";
import { __resetMemoryPrivateIdentities } from "@/lib/privateIdentityStore";
import {
  __resetMemoryProfiles,
  __seedMemoryOwnedProfile,
  memoryProfileStore,
  type ProfileRecord,
} from "@/lib/profileStore";
import { clearSocialMemoryBlocks, setSocialMemoryBlock, setSocialMemoryMute } from "@/lib/socialBlockMemory";
import * as pintDrops from "@/lib/pintDrops";

const signedOut = { ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in to use Social." };

function readAs(profile: ProfileRecord): void {
  routeState.access = {
    ok: true,
    actor: { accountId: `account-${profile.handle}`, profileId: profile.id, handle: profile.handle },
    authUserId: profile.userId,
  };
}

async function mutual(a: string, b: string): Promise<void> {
  await followStore().follow(a, b);
  await followStore().follow(b, a);
}

function friendsCheckIn(handle: string, over: Partial<NormalizedCheckInInput> = {}) {
  return checkInStore().create({
    handle,
    areaSlug: "brixton",
    venueId: null,
    note: null,
    visibility: "friends",
    ...over,
  });
}

async function readHandles(path = "/api/check-ins"): Promise<string[]> {
  const res = await GET(new Request(`http://localhost${path}`));
  expect(res.status).toBe(200);
  const data = (await res.json()) as { checkIns: { handle: string }[] };
  return data.checkIns.map((c) => c.handle).sort();
}

function postBody(body: unknown): Request {
  return new Request("http://localhost/api/check-ins", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function deleteBody(body: unknown): Request {
  return new Request("http://localhost/api/check-ins", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  delete process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryCheckIns();
  __resetMemoryFollows();
  __resetMemoryProfiles();
  for (const handle of ["reader", "amy", "stranger"]) {
    await memoryProfileStore.ensure(handle);
  }
  routeState.access = signedOut;
});

afterEach(() => {
  vi.restoreAllMocks();
  clearSocialMemoryBlocks();
  __resetMemoryPrivateIdentities();
});

describe("GET /api/check-ins?mine=1", () => {
  function read(token: string): Promise<Response> {
    return GET(new Request("http://localhost/api/check-ins?mine=1&viewer=owner", {
      headers: { authorization: `Bearer fixture-${token}` },
    }));
  }

  it("answers only the caller's own check-in, even when Social access is refused", async () => {
    __seedMemoryOwnedProfile("owner", "user-owner");
    __seedMemoryOwnedProfile("other", "user-other");
    await friendsCheckIn("owner");
    routeState.access = { ok: false, status: 403, code: "SOCIAL_ACCOUNT_SUSPENDED", error: "Social access is suspended." };
    const res = await read("owner");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await res.json()).toMatchObject({ mine: { handle: "owner", areaSlug: "brixton" } });
    expect(await (await read("other")).json()).toEqual({ mine: null });
    expect((await GET(new Request("http://localhost/api/check-ins?mine=1&viewer=owner"))).status).toBe(401);
  });

  it("answers a retryable 503, never null, when the store cannot be read", async () => {
    __seedMemoryOwnedProfile("owner", "user-owner");
    vi.spyOn(checkInStore(), "listByHandles").mockRejectedValueOnce(new Error("Database unavailable"));
    const res = await read("owner");
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "STORE_UNAVAILABLE", retryable: true });
  });
});

describe("Social rollback", () => {
  it("blocks check-in reads and writes before touching the store", async () => {
    process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH = "0";

    const read = await GET(new Request("http://localhost/api/check-ins?scope=area"));
    const write = await POST(postBody({ handle: "reader", areaSlug: "shoreditch" }));
    const remove = await DELETE(deleteBody({ handle: "reader" }));

    for (const response of [read, write, remove]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: "Social is in preview right now.",
        code: "SOCIAL_PREVIEW",
        retryable: false,
      });
    }
  });
});

describe("POST /api/check-ins", () => {
  it("limits an address before reading its request body", async () => {
    vi.spyOn(pintDrops, "isLimited").mockResolvedValue(true);
    const request = new Request("http://localhost/api/check-ins", { method: "POST", body: "{" });
    expect((await POST(request)).status).toBe(429);
    expect(request.bodyUsed).toBe(false);
  });

  it("rejects oversized request bodies", async () => {
    expect((await POST(postBody({ handle: "x".repeat(65536) }))).status).toBe(413);
  });

  it("creates a check-in (201) for a valid body", async () => {
    const res = await POST(postBody({ handle: "reader", areaSlug: "shoreditch", note: "out" }));
    expect(res.status).toBe(201);
    const data = (await res.json()) as { checkIn?: { handle: string; areaSlug: string } };
    expect(data.checkIn?.handle).toBe("reader");
    expect(data.checkIn?.areaSlug).toBe("shoreditch");
  });

  it("stores no profile row when an anonymous check-in names a handle nobody holds", async () => {
    const res = await POST(
      postBody({ handle: "newname", areaSlug: "shoreditch", visibility: "area" }),
    );
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({
      error: "Sign in to check in.",
      code: "UNAUTHENTICATED",
    });
    expect(await memoryProfileStore.getByHandle("newname")).toBeNull();

    const area = await GET(new Request("http://localhost/api/check-ins?scope=area"));
    const data = (await area.json()) as { checkIns: { handle: string }[] };
    expect(data.checkIns.map((c) => c.handle)).not.toContain("newname");

    const claimed = await memoryProfileStore.createOwned("newname", "user-real");
    expect(claimed.userId).toBe("user-real");
  });

  it("400s a malformed body", async () => {
    const res = await POST(
      new Request("http://localhost/api/check-ins", { method: "POST", body: "{oops" }),
    );
    expect(res.status).toBe(400);
  });

  it("400s a missing handle", async () => {
    const res = await POST(postBody({ areaSlug: "shoreditch" }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: "Choose a handle in your account first.",
    });
  });

  it("creates a no-area check-in (the out-tonight beacon shape)", async () => {
    const res = await POST(postBody({ handle: "reader" }));
    expect(res.status).toBe(201);
    const data = (await res.json()) as { checkIn?: { handle: string; areaSlug: string | null } };
    expect(data.checkIn?.handle).toBe("reader");
    expect(data.checkIn?.areaSlug).toBeNull();
  });
});

describe("DELETE /api/check-ins", () => {
  it("ends the caller's own check-in early (200)", async () => {
    await POST(postBody({ handle: "reader", areaSlug: "shoreditch" }));
    const res = await DELETE(deleteBody({ handle: "reader" }));
    expect(res.status).toBe(200);
    expect(await checkInStore().listByHandles(["reader"], Date.now())).toEqual([]);
  });

  it("400s a missing handle", async () => {
    const res = await DELETE(deleteBody({}));
    expect(res.status).toBe(400);
  });

  it("400s a malformed body", async () => {
    const res = await DELETE(
      new Request("http://localhost/api/check-ins", { method: "DELETE", body: "{oops" }),
    );
    expect(res.status).toBe(400);
  });

  it("does not error when the caller has no active check-in (idempotent off)", async () => {
    const res = await DELETE(deleteBody({ handle: "reader" }));
    expect(res.status).toBe(200);
  });
});

describe("GET /api/check-ins", () => {
  let ben: ProfileRecord;

  beforeEach(() => {
    ben = __seedMemoryOwnedProfile("ben", "user-ben");
    readAs(ben);
  });

  it("returns a mutual's check-in and the reader's own", async () => {
    __seedMemoryOwnedProfile("ana", "user-ana");
    await mutual("ben", "ana");
    await friendsCheckIn("ana");
    await friendsCheckIn("ben");
    expect(await readHandles()).toEqual(["ana", "ben"]);
  });

  it("does not return a non-mutual's check-in", async () => {
    __seedMemoryOwnedProfile("ana", "user-ana");
    await followStore().follow("ben", "ana");
    await friendsCheckIn("ana");
    await friendsCheckIn("stranger");
    expect(await readHandles()).toEqual([]);
  });

  it("hides a mutual across a block, whichever side made it", async () => {
    const ana = __seedMemoryOwnedProfile("ana", "user-ana");
    const cal = __seedMemoryOwnedProfile("cal", "user-cal");
    await mutual("ben", "ana");
    await mutual("ben", "cal");
    await friendsCheckIn("ana", { venueId: "venue-1vle947", note: "out" });
    await friendsCheckIn("cal");
    expect(await readHandles()).toEqual(["ana", "cal"]);

    setSocialMemoryBlock(ana.id, ben.id, true);
    setSocialMemoryBlock(ben.id, cal.id, true);
    expect(await readHandles()).toEqual([]);
  });

  it("shows nothing to a reader who is signed out or suspended", async () => {
    __seedMemoryOwnedProfile("ana", "user-ana");
    await mutual("ben", "ana");
    await friendsCheckIn("ana");

    for (const access of [
      signedOut,
      { ok: false, status: 403, code: "SOCIAL_ACCOUNT_SUSPENDED", error: "Social access is suspended." },
    ]) {
      routeState.access = access;
      expect(await readHandles()).toEqual([]);
      expect(await readHandles("/api/check-ins?viewer=ben")).toEqual([]);
    }
  });

  it.each([
    ["the reader could not be checked", "/api/check-ins", () => {
      routeState.access = { ok: false, status: 503, code: "SOCIAL_ACCESS_UNAVAILABLE", error: "Social access checks are unavailable right now.", retryable: true };
    }],
    ["a friend cannot be checked", "/api/check-ins", async () => {
      await mutual("reader", "amy");
      const read = memoryProfileStore.getByHandle.bind(memoryProfileStore);
      vi.spyOn(memoryProfileStore, "getByHandle").mockImplementation((handle) =>
        handle === "amy" ? Promise.reject(new Error("down")) : read(handle));
    }],
    ["the lot read fails", "/api/check-ins", () => vi.spyOn(followStore(), "listMutuals").mockRejectedValueOnce(new Error("down"))],
    ["the area read fails", "/api/check-ins?scope=area", () => vi.spyOn(checkInStore(), "listByVisibility").mockRejectedValueOnce(new Error("down"))],
  ])("does not answer that nobody is out when %s", async (_case, path, fail) => {
    readAs((await memoryProfileStore.getByHandle("reader"))!);
    await fail();
    const res = await GET(new Request(`http://localhost${path}`));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Could not check who is out. Try again.", code: "STORE_UNAVAILABLE", retryable: true });
  });

  it("scope=area returns only area-public check-ins", async () => {
    await POST(postBody({ handle: "reader", areaSlug: "camden", visibility: "friends" }));
    await POST(postBody({ handle: "amy", areaSlug: "camden", visibility: "area" }));
    const res = await GET(new Request("http://localhost/api/check-ins?scope=area"));
    const data = (await res.json()) as { checkIns: { handle: string; visibility: string }[] };
    expect(data.checkIns.every((c) => c.visibility === "area")).toBe(true);
    expect(data.checkIns.map((c) => c.handle)).toContain("amy");
    expect(data.checkIns.map((c) => c.handle)).not.toContain("reader");
  });
});

describe("private availability", () => {
  const url = "http://localhost/api/check-ins?scope=availability";
  const load = () => GET(new Request(url));
  const write = (body: unknown) => PUT(new Request(url, {
    method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  }));
  const choice = {
    action: "share", handle: "ben", when: "weekend", today: "2027-03-26", areaSlug: "brixton", audience: ["ana"], expected: null,
  };
  beforeEach(async () => {
    pintDrops.__resetPintDrops();
    __resetMemoryAvailability();
    __resetMemoryMessages();
    vi.stubEnv("PUBMAX_FRIEND_AVAILABILITY", "1");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-26T16:30:00Z"));
    readAs(__seedMemoryOwnedProfile("ben", "user-ben"));
    for (const handle of ["ana", "cal"]) {
      __seedMemoryOwnedProfile(handle, "user-" + handle);
      await mutual("ben", handle);
    }
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("refuses unverified, disabled, stale, mismatched, one-way and empty audiences without posting an ordinary check-in", async () => {
    vi.stubEnv("PUBMAX_FRIEND_AVAILABILITY", "");
    expect(await (await load()).json()).toEqual({ status: "off" });
    expect((await write(choice)).status).toBe(503);
    expect((await POST(new Request(url, postBody(choice)))).status).toBe(400);
    expect((await DELETE(new Request(url, deleteBody(choice)))).status).toBe(400);
    vi.stubEnv("PUBMAX_FRIEND_AVAILABILITY", "1");
    expect((await write({ ...choice, handle: "ana" })).status).toBe(403);
    expect((await write({ ...choice, audience: [] })).status).toBe(400);
    expect((await write({ ...choice, today: "2027-03-25" })).status).toBe(409);
    await followStore().unfollow("ana", "ben");
    expect((await write(choice)).status).toBe(409);
    expect(await readHandles()).toEqual([]);
    routeState.access = signedOut;
    expect((await load()).status).toBe(401);
    expect((await write(choice)).status).toBe(401);
  });

  it("shares only with chosen mutuals, hides the audience and checks both sides again on every read", async () => {
    const ben = await memoryProfileStore.getByHandle("ben");
    const ana = await memoryProfileStore.getByHandle("ana");
    expect((await write(choice)).status).toBe(200);
    const own = await (await load()).json();
    expect(own.mine).toMatchObject({ audience: ["ana"], days: ["2027-03-26", "2027-03-27", "2027-03-28"] });
    expect(await readHandles()).toEqual([]);
    readAs((await memoryProfileStore.getByHandle("cal"))!);
    expect(JSON.stringify(await (await load()).json())).not.toContain("brixton");
    readAs(ana!);
    const visible = await (await load()).json();
    expect(visible.friends).toMatchObject([{ handle: "ben", free: { days: own.mine.days, areaSlug: "brixton" } }]);
    expect(visible.friends[0].free).not.toHaveProperty("audience");
    setSocialMemoryMute(ben!.id, ana!.id, true);
    expect(await (await load()).json()).toMatchObject({ friends: [] });
    setSocialMemoryMute(ben!.id, ana!.id, false);
    setSocialMemoryBlock(ben!.id, ana!.id, true);
    expect(await (await load()).json()).toMatchObject({ friends: [] });
    setSocialMemoryBlock(ben!.id, ana!.id, false);
    expect(await (await load()).json()).toMatchObject({ friends: [{ handle: "ben", free: null }] });
    await followStore().unfollow("ben", "ana");
    expect(await (await load()).json()).toMatchObject({ friends: [] });
  });

  function send(to: string, sourceAvailability: unknown) {
    return message(new Request("http://localhost/api/messages", {
      method: "POST",
      headers: { authorization: "Bearer fixture-ben", "content-type": "application/json" },
      body: JSON.stringify({ action: "send", handle: "ben", other: to, body: "Join us?", sourceAvailability }),
    }));
  }

  it("checks both live choices before a new invite and again inside an existing chat", async () => {
    const ben = (await memoryProfileStore.getByHandle("ben"))!;
    const ana = (await memoryProfileStore.getByHandle("ana"))!;
    expect((await write(choice)).ok).toBe(true);
    const { mine } = await (await load()).json();
    readAs(ana);
    expect((await write({ ...choice, handle: "ana", when: "friday", audience: ["ben"] })).ok).toBe(true);
    const { mine: theirs } = await (await load()).json();
    readAs(ben);
    const source = { kind: "free", day: choice.today, mine: mine.revision, theirs: theirs.revision };
    expect((await send("ana", { ...source, day: "2027-03-27" })).status).toBe(409);
    expect((await send("cal", source)).status).toBe(409);
    expect(await memoryMessagesStore.findConversation("ben", "ana")).toBeNull();
    expect((await send("ana", source)).ok).toBe(true);
    readAs(ana);
    expect((await write({ action: "withdraw", handle: "ana", expected: theirs.revision })).ok).toBe(true);
    readAs(ben);
    expect((await send("ana", source)).status).toBe(409);
    await followStore().unfollow("ben", "ana");
    await mutual("ben", "ana");
    expect(await (await load()).json()).toMatchObject({ mine: null });
    expect((await send("ana", source)).status).toBe(409);
  });

  it("refuses a replaced or expired check-in even with a previous conversation", async () => {
    const checkIn = await friendsCheckIn("ana");
    const source = { kind: "out", day: choice.today, checkInId: checkIn.id };
    expect((await send("ana", source)).ok).toBe(true);
    await checkInStore().deleteForHandle("ana");
    await friendsCheckIn("ana");
    expect((await send("ana", source)).status).toBe(409);
  });

  it("refuses a stale overwrite, withdraws immediately, and expires at London midnight across the clock change", async () => {
    expect((await write(choice)).status).toBe(200);
    const { mine } = await (await load()).json();
    expect((await write({ ...choice, audience: ["cal"] })).status).toBe(409);
    vi.stubEnv("PUBMAX_SOCIAL_FREEZE", "social");
    expect((await write({ ...choice, expected: mine.revision })).status).toBe(503);
    expect((await write({ action: "withdraw", handle: "ben", expected: mine.revision })).status).toBe(200);
    expect(await (await load()).json()).toMatchObject({ mine: null });
    vi.stubEnv("PUBMAX_SOCIAL_FREEZE", "off");
    expect((await write(choice)).status).toBe(200);
    expect((await write({ action: "withdraw", handle: "ben", expected: mine.revision })).status).toBe(409);
    vi.setSystemTime(new Date("2027-03-28T22:59:59Z"));
    expect(await (await load()).json()).toMatchObject({ mine: { days: ["2027-03-28"] } });
    vi.setSystemTime(new Date("2027-03-28T23:00:00Z"));
    expect(await (await load()).json()).toMatchObject({ mine: null });
  });
});
