import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const configured = vi.hoisted(() => ({ value: false }));
const caller = vi.hoisted(() => ({ id: null as string | null }));

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    callerUserId: () => Promise.resolve(caller.id),
  };
});
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => configured.value,
    requiresSupabaseStore: () => false,
  };
});
vi.mock("@/lib/profileStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/profileStore")>();
  return {
    ...actual,
    profileStore: () => actual.memoryProfileStore,
    // messageAuth picks supabaseProfileStore itself once the durable seam is on.
    // Point that binding at the memory store so the test can see the owned row.
    supabaseProfileStore: actual.memoryProfileStore,
  };
});

// The alias ledger behind gateHandleAction stays beside the memory profiles.
vi.mock("@/lib/identityHandleStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/identityHandleStore")>();
  return { ...actual, identityHandleStore: () => actual.memoryIdentityHandleStore };
});

import { GET as getSaved, POST as postSaved } from "@/app/api/saved-pubs/route";
import { POST as postFollow } from "@/app/api/saved-pubs/list-follows/route";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { __resetMemorySavedPubs, supabaseSavedPubsStore } from "@/lib/savedPubsStore";
import { getVenueIndex } from "@/lib/venueIndex";

let venueId = "";

beforeAll(async () => {
  const index = await getVenueIndex();
  venueId = [...index.keys()][0] ?? "";
});

beforeEach(() => {
  configured.value = false;
  caller.id = null;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;
  __resetMemoryProfiles();
  __resetMemorySavedPubs();
});

function save(handle: string): Promise<Response> {
  return postSaved(
    new Request("http://localhost/api/saved-pubs", {
      method: "POST",
      body: JSON.stringify({ handle, venueId, listType: "Historic" }),
    }),
  );
}

function follow(follower: string, owner: string): Promise<Response> {
  return postFollow(
    new Request("http://localhost/api/saved-pubs/list-follows", {
      method: "POST",
      body: JSON.stringify({ follower, owner, listType: "Date Night" }),
    }),
  );
}

describe("keyless saved-pub demo", () => {
  it("keeps a save for a handle that has no profile row", async () => {
    const res = await save("keylessmint");
    expect(res.status).toBe(200);
    expect((await res.json()).saved).toHaveLength(1);
    expect(await memoryProfileStore.getByHandle("keylessmint")).toBeNull();
  });

  it("keeps a list follow without minting either handle", async () => {
    const res = await follow("keylessken", "keylesssam");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ following: true });
    expect(await memoryProfileStore.getByHandle("keylessken")).toBeNull();
    expect(await memoryProfileStore.getByHandle("keylesssam")).toBeNull();
  });
});

describe("saved-pub reads for a withdrawn handle", () => {
  it("answers unavailable, never an empty list, when the owner's bearer cannot be checked", async () => {
    for (const url of [
      "http://localhost/api/saved-pubs?handle=pubmaxx_smoke&lists=1",
      "http://localhost/api/saved-pubs?handle=pubmaxx_smoke",
    ]) {
      const res = await getSaved(new Request(url, { headers: { authorization: "Bearer owner-token" } }));
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ code: "STORE_UNAVAILABLE", retryable: true });
    }
  });
});

describe("durable anonymous saved-pub writes", () => {
  // These cases prove the profile gate. The durable store has no database here.
  function durableSaveSucceeds() {
    vi.spyOn(supabaseSavedPubsStore, "toggleSaved").mockResolvedValueOnce({ status: "ready", rows: [] });
  }
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not refuse an anonymous save when the profile row already exists", async () => {
    configured.value = true;
    await memoryProfileStore.ensure("legacymint");
    durableSaveSucceeds();
    const res = await save("legacymint");
    expect(res.status).toBe(200);
    expect((await memoryProfileStore.getByHandle("legacymint"))?.userId).toBeUndefined();
  });

  it("refuses a save when the handle has no profile", async () => {
    configured.value = true;
    const res = await save("durablemint");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: "Profile not found.",
      code: "NOT_FOUND",
      retryable: false,
    });
    expect(await memoryProfileStore.getByHandle("durablemint")).toBeNull();
  });

  it("answers a retryable 503 when the profile read fails after the gate", async () => {
    configured.value = true;
    await memoryProfileStore.ensure("flakymint");
    const read = memoryProfileStore.getByHandle.bind(memoryProfileStore);
    const spy = vi
      .spyOn(memoryProfileStore, "getByHandle")
      .mockImplementationOnce(read)
      .mockRejectedValueOnce(new Error("read failed"));
    try {
      const res = await save("flakymint");
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error: "Profile storage is unavailable.",
        code: "STORE_UNAVAILABLE",
        retryable: true,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("refuses a list follow that would mint the follower or the named owner", async () => {
    configured.value = true;
    const missingFollower = await follow("durableken", "durablesam");
    expect(missingFollower.status).toBe(404);

    await memoryProfileStore.ensure("durableken");
    const missingOwner = await follow("durableken", "durablesam");
    expect(missingOwner.status).toBe(404);
    expect(await memoryProfileStore.getByHandle("durablesam")).toBeNull();
  });

  it("does not refuse a signed-in save whose gate already owns the handle", async () => {
    configured.value = true;
    caller.id = "user-mint";
    durableSaveSucceeds();
    const res = await save("signedmint");
    expect(res.status).toBe(200);
    expect(await memoryProfileStore.getByHandle("signedmint")).toMatchObject({
      userId: "user-mint",
    });
  });
});
