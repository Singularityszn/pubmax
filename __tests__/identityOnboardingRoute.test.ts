import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
  };
});

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    callerUserId: async () => authState.userId,
  };
});

import { GET, PATCH, POST } from "@/app/api/identity/onboarding/route";
import { __resetMemoryIdentityHandles } from "@/lib/identityHandleStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryPrivateIdentities } from "@/lib/privateIdentityStore";
import {
  __resetMemoryProfiles,
  __seedMemoryLegacyProfile,
  memoryProfileStore,
} from "@/lib/profileStore";

function request(method = "GET", body?: unknown): Request {
  return new Request("http://localhost/api/identity/onboarding", {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

beforeEach(() => {
  authState.userId = null;
  __resetMemoryProfiles();
  __resetMemoryIdentityHandles();
  __resetMemoryPrivateIdentities();
  __resetPintDrops();
});

describe("/api/identity/onboarding", () => {
  it.each([["POST", POST], ["PATCH", PATCH]] as const)("rejects a signed-in %s without a JSON object", async (method, handler) => {
    authState.userId = "fake-user";
    const response = await handler(new Request("http://localhost/api/identity/onboarding", {
      method,
      headers: { "Content-Type": "application/json" },
      body: "null",
    }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "MALFORMED_REQUEST", retryable: false });
  });

  it("requires a verified account", async () => {
    expect((await GET(request())).status).toBe(401);
    expect((await POST(request("POST", { handle: "night_owl" }))).status).toBe(401);
  });

  it("reports incomplete state without inventing an email-derived handle", async () => {
    authState.userId = "user-1";
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ complete: false });
  });

  it("claims a handle and asks no age question", async () => {
    authState.userId = "user-1";
    const claimed = await POST(request("POST", { handle: "night_owl" }));
    expect(claimed.status).toBe(201);
    expect(await claimed.json()).toEqual({
      complete: true,
      handle: "night_owl",
      // The first claim in a fresh store lands inside the first hundred, so the
      // claim underneath grants a founding number and it rides out here.
      foundingMemberNumber: 1,
    });
    expect(await memoryProfileStore.getByHandle("night_owl")).not.toBeNull();

    // A date of birth an old client still sends is neither stored nor judged.
    authState.userId = "user-2";
    const dated = await POST(
      request("POST", { handle: "day_owl", dateOfBirth: "not-a-date" }),
    );
    expect(dated.status).toBe(201);
    expect(await dated.json()).toEqual({
      complete: true,
      handle: "day_owl",
      foundingMemberNumber: 2,
    });
    expect(await (await GET(request())).json()).toEqual({
      complete: true,
      handle: "day_owl",
    });
  });

  it("distinguishes reserved handles from taken handles", async () => {
    authState.userId = "user-1";
    let response = await POST(
      request("POST", { handle: "karan" }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "reserved",
      error: "That handle is not available.",
    });

    await memoryProfileStore.createOwned("night_owl", "user-other");
    response = await POST(
      request("POST", { handle: "night_owl" }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: "taken",
      error: "That handle is already taken.",
    });
  });

  it("limits the canonical handle claim mutation to 20 attempts", async () => {
    authState.userId = "user-1";
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await POST(
        new Request("http://localhost/api/identity/onboarding", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "198.51.100.4",
          },
          body: "{",
        }),
      );
      expect(response.status).toBe(400);
    }

    const response = await POST(
      new Request("http://localhost/api/identity/onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.4",
        },
        body: "{",
      }),
    );
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: "Too many handle attempts. Try again shortly.",
      code: "RATE_LIMITED",
      retryable: true,
    });
  });

  it("keeps a legacy unlinked handle frozen", async () => {
    authState.userId = "user-1";
    const legacy = __seedMemoryLegacyProfile("old_timer");

    const response = await POST(
      request("POST", { handle: "old_timer" }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: "taken",
      error: "That handle is already taken.",
      retryable: false,
    });
    expect(await memoryProfileStore.getByUserId("user-1")).toBeNull();
    expect((await memoryProfileStore.getByHandle("old_timer"))?.id).toBe(legacy.id);
  });

  it("lets the account owner edit and clear private optional details", async () => {
    authState.userId = "user-1";
    await POST(request("POST", { handle: "night_person" }));
    await PATCH(request("PATCH", { fullName: "Old Name", sex: "female" }));

    const response = await PATCH(
      request("PATCH", {
        fullName: "New Name",
        sex: "",
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      complete: true,
      handle: "night_person",
      fullName: "New Name",
    });
  });

  it("spends a budget on a details save, like every other write", async () => {
    authState.userId = "user-1";
    await POST(request("POST", { handle: "night_person" }));
    let last: Response | null = null;
    for (let i = 0; i < 21; i += 1) {
      last = await PATCH(request("PATCH", { fullName: `Name ${i}` }));
    }
    expect(last?.status).toBe(429);
    expect((await last!.json()).code).toBe("RATE_LIMITED");
  });

  it("round-trips a saved name back through GET", async () => {
    // Defect 3: the founder must see the name land and read back through the
    // app's own read path (private_account_identities.full_name).
    authState.userId = "user-1";
    await POST(request("POST", { handle: "night_person" }));
    const saved = await PATCH(request("PATCH", { fullName: "Karan Founder" }));
    expect(saved.status).toBe(200);

    const readBack = await GET(request());
    expect(readBack.status).toBe(200);
    expect(await readBack.json()).toMatchObject({ fullName: "Karan Founder" });
  });

  it("lets the account owner set and clear gender", async () => {
    authState.userId = "user-1";
    await POST(request("POST", { handle: "night_person" }));

    const saved = await PATCH(
      request("PATCH", {
        gender: "self_described",
        genderSelfDescribed: "genderfluid",
      }),
    );
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({
      complete: true,
      handle: "night_person",
      gender: "self_described",
      genderSelfDescribed: "genderfluid",
    });

    const cleared = await PATCH(request("PATCH", { gender: "" }));
    expect(await cleared.json()).toEqual({
      complete: true,
      handle: "night_person",
    });

    const reread = await GET(request());
    expect(await reread.json()).toEqual({
      complete: true,
      handle: "night_person",
    });
  });

  it("lets the owner set, change and clear a private date of birth", async () => {
    authState.userId = "user-1";
    await POST(request("POST", { handle: "night_person" }));
    for (const dateOfBirth of ["2015-02-03", "1990-01-01"]) {
      const saved = await PATCH(request("PATCH", { dateOfBirth }));
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject({ dateOfBirth });
      expect(await (await GET(request())).json()).toMatchObject({ dateOfBirth });
    }
    const unchanged = await PATCH(request("PATCH", { fullName: "Night Person" }));
    expect(await unchanged.json()).toMatchObject({ dateOfBirth: "1990-01-01" });
    const dateOnly = await PATCH(request("PATCH", { dateOfBirth: "2015-02-03" }));
    expect(await dateOnly.json()).toMatchObject({ fullName: "Night Person", dateOfBirth: "2015-02-03" });
    for (const dateOfBirth of ["2023-02-29", "9999-01-01", null]) {
      const invalid = await PATCH(request("PATCH", { dateOfBirth }));
      expect(invalid.status).toBe(400);
    }
    const cleared = await PATCH(request("PATCH", { dateOfBirth: "" }));
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).not.toHaveProperty("dateOfBirth");
    expect(await (await GET(request())).json()).not.toHaveProperty("dateOfBirth");
  });

  it("lets a claim-path account with no identity row save details with no date of birth", async () => {
    // A handle claimed through the early path has no
    // private_account_identities row. The first details save CREATES it, and
    // it needs nothing but a profile to attach to.
    authState.userId = "user-claim-path";
    await memoryProfileStore.createOwned("early_claimer", "user-claim-path");

    const before = await GET(request());
    expect(await before.json()).toEqual({ complete: true, handle: "early_claimer" });

    const saved = await PATCH(request("PATCH", { fullName: "Karan Founder" }));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({
      complete: true,
      handle: "early_claimer",
      fullName: "Karan Founder",
    });

    const readBack = await GET(request());
    expect(await readBack.json()).toEqual({
      complete: true,
      handle: "early_claimer",
      fullName: "Karan Founder",
    });
  });

  it("asks an account with no profile to claim a handle first", async () => {
    authState.userId = "user-no-profile";
    const noProfile = await PATCH(request("PATCH", { fullName: "Karan Founder" }));
    expect(noProfile.status).toBe(409);
    expect(await noProfile.json()).toMatchObject({
      code: "CONFLICT",
      error: "Claim your handle before saving private details.",
    });
  });
});
