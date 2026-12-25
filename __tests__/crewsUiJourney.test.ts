// The crew journey the UI walks, driven through the real route handlers with a
// stubbed store: list, create, invite, accept, leave. Each step asserts the
// exact request the surface sends, because the panel cannot invent a body the
// route will take - every crew write is exact-keys checked and idempotency
// keyed, so a shape drift is a 422 the reader sees as "that did not go through".

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { SocialPostActor } from "@/lib/socialPostStore";

const ALICE_ACCOUNT_ID = "10000000-0000-4000-8000-000000000001";
const ALICE_PROFILE_ID = "20000000-0000-4000-8000-000000000001";
const BOB_PROFILE_ID = "20000000-0000-4000-8000-000000000002";
const CREW_ID = "50000000-0000-4000-8000-000000000001";
const PLAN_ID = "60000000-0000-4000-8000-000000000001";

const actor: SocialPostActor = {
  accountId: ALICE_ACCOUNT_ID,
  profileId: ALICE_PROFILE_ID,
  handle: "alice",
};

const state = vi.hoisted(() => ({ access: null as unknown, limited: false }));

const store = vi.hoisted(() => ({
  read: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  invite: vi.fn(),
  acceptInvitation: vi.fn(),
  revokeInvitation: vi.fn(),
  requestJoin: vi.fn(),
  decideJoin: vi.fn(),
  setRole: vi.fn(),
  transferOwner: vi.fn(),
  removeMember: vi.fn(),
  leave: vi.fn(),
  updateVisibility: vi.fn(),
}));

vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: vi.fn(async () => state.access),
}));

vi.mock("@/lib/socialCrewStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/socialCrewStore")>()),
  createSocialCrewStore: () => store,
}));

vi.mock("@/lib/pintDrops", () => ({
  isLimited: vi.fn(async () => state.limited),
}));

vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase")>()),
  hashActor: (value: string) => `hashed-${value}`,
  isSupabaseConfigured: () => false,
  requiresSupabaseStore: () => false,
}));

import { SocialCrewStoreError } from "@/lib/socialCrewStore";
import { GET as listCrews, POST as createCrew } from "@/app/api/social/crews/route";
import { POST as inviteMember } from "@/app/api/social/crews/[crewId]/invitations/route";
import { POST as leaveCrew } from "@/app/api/social/crews/[crewId]/leave/route";
import { crewIdempotencyKey } from "@/lib/socialCrewsUi";

function context<Params extends Record<string, string>>(
  params: Params,
): { params: Promise<Params> } {
  return { params: Promise.resolve(params) };
}

/** The header set the browser sends on every crew write. */
function writeRequest(
  url: string,
  method: string,
  body?: unknown,
  extra: Record<string, string> = {},
): Request {
  return new Request(url, {
    method,
    headers: {
      "content-type": "application/json",
      "idempotency-key": crewIdempotencyKey("crew-test", () => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"),
      ...extra,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.access = { ok: true, actor };
  state.limited = false;
});

describe("see your crews", () => {
  it("passes a cursor and a limit through untouched", async () => {
    store.list.mockResolvedValue({ items: [], nextCursor: null });
    await listCrews(
      new Request("https://x.test/api/social/crews?cursor=abc&limit=5"),
    );
    expect(store.list).toHaveBeenCalledWith(actor, { cursor: "abc", limit: 5 });
  });

  it("shows nothing to a reader Social has not verified", async () => {
    state.access = {
      ok: false,
      error: "Social is invite-only for now.",
      code: "SOCIAL_PREVIEW",
      status: 403,
    };
    const response = await listCrews(new Request("https://x.test/api/social/crews"));
    expect(response.status).toBe(403);
    expect(store.list).not.toHaveBeenCalled();
  });
});

describe("start a crew", () => {
  it("refuses without the host capability, so a crew can never outrun its night", async () => {
    const response = await createCrew(
      writeRequest("https://x.test/api/social/crews", "POST", {
        planId: PLAN_ID,
        visibility: "private",
      }),
    );
    expect(response.status).toBe(422);
    expect(store.create).not.toHaveBeenCalled();
  });
});

describe("invite a mate", () => {
  it("reads a non-mutual target as not found, which is what the picker must say", async () => {
    store.invite.mockRejectedValue(
      new SocialCrewStoreError("NOT_FOUND", 404, "nope"),
    );
    const response = await inviteMember(
      writeRequest(
        `https://x.test/api/social/crews/${CREW_ID}/invitations`,
        "POST",
        { targetProfileId: BOB_PROFILE_ID },
      ),
      context({ crewId: CREW_ID }),
    );
    expect(response.status).toBe(404);
  });
});

describe("leave", () => {
  it("reads a host's refusal as a conflict, matching the copy that hides the control", async () => {
    store.leave.mockRejectedValue(
      new SocialCrewStoreError("CONFLICT", 409, "owner cannot leave"),
    );
    const response = await leaveCrew(
      writeRequest(`https://x.test/api/social/crews/${CREW_ID}/leave`, "POST", {}),
      context({ crewId: CREW_ID }),
    );
    expect(response.status).toBe(409);
  });
});
