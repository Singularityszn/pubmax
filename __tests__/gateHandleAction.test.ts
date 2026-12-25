import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/authServer", () => ({
  callerUserId: vi.fn(),
}));

// These cases set the alias ledger directly to model absent and colliding rows.
const identity = vi.hoisted(() => ({ aliases: new Map<string, string>() }));
vi.mock("@/lib/identityHandleStore", () => ({
  identityHandleStore: () => ({
    aliasProfileId: async (handle: string) => identity.aliases.get(handle) ?? null,
  }),
  memoryIdentityHandleStore: {
    aliasProfileId: async (handle: string) => identity.aliases.get(handle) ?? null,
  },
}));

import { callerUserId } from "@/lib/authServer";
import { gateHandleAction } from "@/lib/profileOwnership";
import {
  memoryProfileStore,
  __resetMemoryProfiles,
  __seedMemoryLegacyProfile,
  __seedMemoryOwnedProfile,
  __tombstoneMemoryProfile,
} from "@/lib/profileStore";

const mockedCaller = vi.mocked(callerUserId);

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryProfiles();
  identity.aliases.clear();
  mockedCaller.mockReset();
  mockedCaller.mockResolvedValue(null);
});

function req(init?: RequestInit): Request {
  return new Request("http://localhost/api/test", init);
}

describe("gateHandleAction", () => {
  it("REJECTS an anonymous caller on a linked handle", async () => {
    await memoryProfileStore.createOwned("ken", "user-abc");
    const gate = await gateHandleAction(req(), "ken");
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.status).toBe(403);
  });

  it("allows the matching owner and is idempotent when already linked", async () => {
    await memoryProfileStore.createOwned("ken", "user-abc");
    mockedCaller.mockResolvedValue("user-abc");
    const gate = await gateHandleAction(req(), "ken");
    expect(gate.allowed).toBe(true);
  });

  it("does not link on authenticated read of an unlinked handle", async () => {
    mockedCaller.mockResolvedValue("user-new");
    const gate = await gateHandleAction(req(), "fresh");
    expect(gate.allowed).toBe(true);
    const row = await memoryProfileStore.getByHandle("fresh");
    expect(row).toBeNull();
  });

  it("links on first authenticated write of an unlinked handle", async () => {
    mockedCaller.mockResolvedValue("user-new");
    const gate = await gateHandleAction(req({ method: "POST" }), "fresh");
    expect(gate.allowed).toBe(true);
    const row = await memoryProfileStore.getByHandle("fresh");
    expect(row?.userId).toBe("user-new");
  });

  it.each(["karan", "sarah", "carol", "erin"])(
    "never links reserved handle %s on authenticated write",
    async (handle) => {
      mockedCaller.mockResolvedValue("user-new");

      const gate = await gateHandleAction(req({ method: "POST" }), handle);

      expect(gate).toMatchObject({
        allowed: false,
        status: 409,
        error: "That handle is not available.",
      });
      expect((await memoryProfileStore.getByHandle(handle))?.userId).toBeUndefined();
    },
  );

  it("REJECTS a different signed-in user on a linked handle", async () => {
    await memoryProfileStore.createOwned("ken", "user-abc");
    mockedCaller.mockResolvedValue("user-xyz");
    const gate = await gateHandleAction(req(), "ken");
    expect(gate.allowed).toBe(false);
    if (!gate.allowed) expect(gate.status).toBe(403);
  });
});

// Audit finding lib/profileOwnership:gateHandleAction-unlinked-lane-ignores-tombstone-and-retired-alias.
// The demo lane is for a handle nobody holds. A deleted account's tombstone and
// a renamed account's retired alias are both held, and the claim and rename
// doors already refuse them, so the anonymous lane may not write under them.
describe("gateHandleAction on a reserved handle", () => {
  const METHODS = ["GET", "POST", "PATCH", "DELETE"] as const;

  it.each(METHODS)("answers 404 to every caller on a deleted account's profile (%s)", async (method) => {
    await __seedMemoryOwnedProfile("departed", "user-departed");
    __tombstoneMemoryProfile("departed");
    for (const caller of [null, "user-other"]) {
      mockedCaller.mockResolvedValue(caller);
      const gate = await gateHandleAction(req({ method }), "departed");
      expect(gate).toEqual({ allowed: false, status: 404, error: "Profile not found." });
    }
  });

  it("keeps the inbox read's not-owner answer on a tombstone", async () => {
    await __seedMemoryOwnedProfile("departed", "user-departed");
    __tombstoneMemoryProfile("departed");
    const gate = await gateHandleAction(req(), "departed", null, { requireAccountOwner: true });
    expect(gate).toMatchObject({ allowed: false, status: 403 });
  });

  it.each(METHODS)("answers 409 to a stranger on a retired alias (%s)", async (method) => {
    identity.aliases.set("old_name", "user-renamed");
    for (const caller of [null, "user-other", "user-renamed"]) {
      mockedCaller.mockResolvedValue(caller);
      const gate = await gateHandleAction(req({ method }), "old_name");
      expect(gate).toEqual({ allowed: false, status: 409, error: "That handle is not available." });
    }
    expect(await memoryProfileStore.getByHandle("old_name")).toBeNull();
  });
});
