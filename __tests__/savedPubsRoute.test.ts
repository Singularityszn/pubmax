import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Handler-level coverage for app/api/saved-pubs/route.ts. The route selects the
// process-memory savedPubsStore, pinned deterministically at the @/lib/supabase
// seam (isSupabaseConfigured() === false) — NOT via a NODE_ENV stub, which Vite
// bakes at transform time (a runtime stub is a silent no-op under a production
// build; backend selection reads SUPABASE_*, never NODE_ENV). See
// profileOwnershipRoute / pintDrops for the house pattern. The DTO enrichment
// still resolves a real venue NAME + map url through lib/venueIndex (the bundled
// dataset, read from disk server-side). We pull one real (id, name) from that
// index up front so the "venue names present in the DTO" assertion is exact.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});

vi.mock("@/lib/authServer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/authServer")>()),
  callerUserId: async (request: Request) => request.headers.get("x-test-user"),
}));

import { GET as GET_FOLLOWED } from "@/app/api/saved-pubs/list-follows/route";
import { GET, POST } from "@/app/api/saved-pubs/route";
import { __resetMemoryFollows, followStore } from "@/lib/followStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryProfiles, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { __resetMemorySavedListFollows, __resetMemorySavedPubs, savedListFollowsStore } from "@/lib/savedPubsStore";
import * as venueIndex from "@/lib/venueIndex";
import { getVenueIndex } from "@/lib/venueIndex";
import { defined } from "@/__tests__/helpers/defined";

const URL_BASE = "http://localhost/api/saved-pubs";

let REAL_VENUE_ID = "";
const NON_PUB_VENUE_ID = "food-best-turkish-kebab";

function expectNoStore(res: Response): void {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
}

beforeAll(async () => {
  const { resolveVenue: realResolveVenue } =
    await vi.importActual<typeof import("@/lib/venueIndex")>("@/lib/venueIndex");
  vi.spyOn(venueIndex, "resolveVenue").mockImplementation(async (id) => {
    if (id === NON_PUB_VENUE_ID) {
      return {
        id,
        name: "Best Turkish Kebab",
        borough: "Westminster",
        lat: 51.513,
        lng: -0.132,
        kind: "food",
      };
    }
    return realResolveVenue(id);
  });
  const index = await getVenueIndex();
  const [id] = defined([...index.entries()][0]);
  REAL_VENUE_ID = id;
});

function post(body: unknown, headers?: Record<string, string>): Promise<Response> {
  return POST(
    new Request(URL_BASE, { method: "POST", body: JSON.stringify(body), headers }),
  );
}

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryFollows();
  __resetMemoryProfiles();
  __resetMemorySavedListFollows();
  __resetMemorySavedPubs();
  __resetPintDrops();
});

describe("a private account's lists", () => {
  it("checks each private list owner against the verified viewer in a mixed batch", async () => {
    const profiles = profileStore();
    const follows = followStore();
    for (const owner of ["outgoing", "incoming", "mutual", "othermate", "mylist", "openlist"]) {
      await profiles.createOwned(owner, `user-${owner}`);
      if (owner !== "openlist") await profiles.update(owner, { visibility: "private" });
      await savedListFollowsStore().followList("mixedreader", owner, "Date Night");
    }
    await follows.follow("mylist", "outgoing");
    await follows.follow("incoming", "mylist");
    for (const mate of ["mutual", "othermate"]) {
      await follows.follow("mylist", mate);
      await follows.follow(mate, "mylist");
    }
    const read = async (user?: string) => {
      const request = new Request(`${URL_BASE}/list-follows?follower=mixedreader&viewer=mylist`, {
        headers: user ? { "x-test-user": user } : {},
      });
      const { followedLists } = await (await GET_FOLLOWED(request)).json();
      return followedLists.map((list: { ownerHandle: string }) => list.ownerHandle).sort();
    };
    expect(await read()).toEqual(["openlist"]);
    const visible = ["mutual", "mylist", "openlist", "othermate"];
    expect(await read("user-mylist")).toEqual(visible);
    const readEdges = follows.edgesWith.bind(follows);
    const edges = vi.spyOn(follows, "edgesWith");
    try {
      edges.mockRejectedValueOnce(new Error("temporary failure"));
      expect(await read("user-mylist")).toEqual(visible);
      edges.mockImplementation((viewer, handles) => handles.includes("mutual")
        ? Promise.reject(new Error("one owner unavailable"))
        : readEdges(viewer, handles));
      expect(await read("user-mylist")).toEqual(["mylist", "openlist", "othermate"]);
      edges.mockClear().mockRejectedValue(new Error("down"));
      expect(await read("user-mylist")).toEqual(["mylist", "openlist"]);
      expect(edges.mock.calls.length).toBeLessThanOrEqual(3);
    } finally {
      edges.mockRestore();
    }
  });

  it("answers the owner and a friend, and refuses everybody else", async () => {
    await post({ handle: "quietkev", venueId: REAL_VENUE_ID, listType: "Want to Visit", note: "Back room" });
    await savedListFollowsStore().followList("reader", "quietkev", "Want to Visit");
    const row = { id: "p1", handle: "quietkev", userId: "owner", visibility: "private" } as ProfileRecord;
    const profile = vi.spyOn(profileStore(), "getByHandle").mockImplementation(async (handle) => handle === "quietkev" ? row : null);
    const names = vi.spyOn(profileStore(), "getHandleByUserId").mockImplementation(async (id) => id);
    const follows = vi.spyOn(followStore(), "isFollowing").mockImplementation(async (a, b) => [a, b].includes("mate"));
    const read = (user: string | null, query: string, handler = GET) =>
      handler(new Request(`${URL_BASE}?${query}`, { headers: user ? { "x-test-user": user } : {} }));
    try {
      for (const user of [null, "stranger"]) {
        for (const response of [await read(user, "handle=quietkev"), await read(user, "handle=quietkev&lists=1"),
          await read(user, "follower=quietkev", GET_FOLLOWED),
          await read(user, "owner=quietkev&listType=Want%20to%20Visit", GET_FOLLOWED)]) {
          expect(response.status).toBe(403);
          expect(await response.text()).not.toContain(REAL_VENUE_ID);
        }
        expect(await (await read(user, "follower=reader", GET_FOLLOWED)).json()).toEqual({ followedLists: [] });
      }
      for (const user of ["owner", "mate"]) {
        expect((await (await read(user, "handle=quietkev")).json()).saved).toMatchObject([{ venueId: REAL_VENUE_ID }]);
        expect((await (await read(user, "follower=reader", GET_FOLLOWED)).json()).followedLists).toHaveLength(1);
      }
      profile.mockRejectedValueOnce(new Error("down"));
      expect((await read(null, "handle=quietkev")).status).toBe(503);
    } finally {
      for (const spy of [profile, names, follows]) spy.mockRestore();
    }
  });
});

describe("POST /api/saved-pubs (toggle)", () => {
  it("toggles a save ON then OFF for the same (handle, venue, list)", async () => {
    const on = await post({ handle: "ale", venueId: REAL_VENUE_ID, listType: "Want to Visit" });
    expect(on.status).toBe(200);
    expectNoStore(on);
    expect((await on.json()).saved).toHaveLength(1);

    const off = await post({ handle: "ale", venueId: REAL_VENUE_ID, listType: "Want to Visit" });
    expect(off.status).toBe(200);
    expect((await off.json()).saved).toHaveLength(0);
  });

  it("429s the 9th save from one device across handles", async () => {
    const headers = { "x-forwarded-for": "192.0.2.55" };
    let last: Response | undefined;
    for (let i = 0; i < 9; i++) {
      last = await post(
        { handle: `device-${i}`, venueId: REAL_VENUE_ID, listType: "Historic" },
        headers,
      );
    }
    expect(last!.status).toBe(429);
    expect(await last!.json()).toEqual({
      error: "Wait a moment, then try again.",
      code: "RATE_LIMITED",
      retryable: true,
    });
  });

  it("never leaks actor_hash/status/moderation fields in the saved DTO", async () => {
    const res = await post(
      { handle: "ale", venueId: REAL_VENUE_ID, listType: "Historic", note: "hi" },
      { "x-forwarded-for": "198.51.100.77" },
    );
    const { saved } = await res.json();
    const blob = JSON.stringify(saved);
    // The public DTO is exactly these fields (note optional, present here).
    expect(Object.keys(saved[0]).sort()).toEqual([
      "listType",
      "note",
      "savedAt",
      "venueId",
      "venueMapUrl",
      "venueName",
    ]);
    expect(blob).not.toMatch(/actor_?hash/i);
    expect(blob).not.toMatch(/profile_?id/i);
    expect(blob).not.toMatch(/"status"/);
    expect(blob).not.toContain("198.51.100.77");
  });
});
