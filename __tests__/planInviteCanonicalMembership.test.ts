import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const storeHarness = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
}));

const planHost = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/planCrewIdentity", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/planCrewIdentity")>(),
  planHostUserIdResult: async () => ({ ok: true as const, userId: planHost.userId }),
}));

vi.mock("@/lib/storeBackend", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storeBackend")>();
  return {
    ...actual,
    admin: () => ({ rpc: storeHarness.rpc, from: storeHarness.from }),
  };
});

import {
  PlanCrewFullError,
  PlanHostCannotRsvpError,
  PlanInviteMembershipMismatchError,
  supabaseRsvpStore,
} from "@/lib/planInviteRsvpStore";

const PLAN_ID = "10000000-0000-4000-8000-000000000001";
const MEMBER_ID = "20000000-0000-4000-8000-000000000002";
const SUBMITTER_HASH = "a".repeat(64);

function queryWithRows(rows: Array<Record<string, unknown>>) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    is: vi.fn(),
    update: vi.fn(),
    maybeSingle: vi.fn(async () => ({ data: null, error: null })),
    upsert: vi.fn(async () => ({ error: null })),
    then: (
      resolve: (value: { data: Array<Record<string, unknown>>; error: null; count: number }) => unknown,
    ) => Promise.resolve({ data: rows, error: null, count: 0 }).then(resolve),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.is.mockReturnValue(query);
  query.update.mockReturnValue(query);
  return query;
}

describe("canonical invite RSVP membership store", () => {
  beforeEach(() => {
    planHost.userId = null;
    storeHarness.rpc.mockReset();
    storeHarness.from.mockReset();
    storeHarness.from.mockImplementation(() => queryWithRows([
      {
        id: "30000000-0000-4000-8000-000000000003",
        display_name: "Priya",
        status: "going",
        created_at: "2026-08-30T12:00:00.000Z",
      },
    ]));
  });

  it("uses one atomic RPC and returns the guest capability for Going", async () => {
    storeHarness.rpc.mockResolvedValue({
      data: { outcome: "saved", is_update: false, status_changed: true, member_id: MEMBER_ID },
      error: null,
    });

    const result = await supabaseRsvpStore.upsert(
      PLAN_ID,
      SUBMITTER_HASH,
      "Priya",
      "going",
    );

    expect(storeHarness.rpc).toHaveBeenCalledTimes(1);
    expect(storeHarness.rpc).toHaveBeenCalledWith(
      "save_plan_invite_rsvp_reply",
      expect.objectContaining({
        p_plan_id: PLAN_ID,
        p_submitter_hash: SUBMITTER_HASH,
        p_display_name: "Priya",
        p_status: "going",
        p_member_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        p_existing_member_id: null,
      }),
    );
    // One guest capability (launch review 3.5): the seat the RPC wrote is
    // lifted straight after, live and non-revoked rows only.
    expect(storeHarness.from).toHaveBeenCalledWith("plan_crew_members");
    const memberQuery = storeHarness.from.mock.results[0]?.value as ReturnType<typeof queryWithRows>;
    expect(memberQuery.update).toHaveBeenCalledWith({ can_collaborate: true });
    expect(memberQuery.eq).toHaveBeenCalledWith("plan_id", PLAN_ID);
    expect(memberQuery.eq).toHaveBeenCalledWith("id", MEMBER_ID);
    expect(memberQuery.is).toHaveBeenCalledWith("membership_revoked_at", null);
    expect(result).toMatchObject({
      isUpdate: false,
      statusChanged: true,
      membership: {
        role: "guest",
        collaborationAuthorized: true,
      },
    });
    expect(result.membership?.memberToken).toMatch(/^[0-9a-f]{64}$/);
  });

  it("still saves the RSVP while the notice migration is pending", async () => {
    storeHarness.rpc
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } })
      .mockResolvedValueOnce({ data: { outcome: "saved", is_update: true, member_id: null }, error: null });

    expect(await supabaseRsvpStore.upsert(PLAN_ID, SUBMITTER_HASH, "Priya", "declined"))
      .toMatchObject({ isUpdate: true, statusChanged: false, membership: null });
    expect(storeHarness.rpc).toHaveBeenLastCalledWith(
      "upsert_plan_invite_rsvp_membership_atomic", expect.objectContaining({ p_status: "declined" }),
    );
  });

  it("passes an existing canonical guest membership through the atomic write", async () => {
    storeHarness.rpc.mockResolvedValue({
      data: { outcome: "saved", is_update: false, member_id: MEMBER_ID },
      error: null,
    });

    const result = await supabaseRsvpStore.upsert(
      PLAN_ID,
      SUBMITTER_HASH,
      "Priya",
      "going",
      {
        memberToken: "b".repeat(64),
        identity: {
          memberId: MEMBER_ID,
          role: "guest",
          collaborationAuthorized: false,
        },
      },
    );

    expect(storeHarness.rpc).toHaveBeenCalledWith(
      "save_plan_invite_rsvp_reply",
      expect.objectContaining({ p_existing_member_id: MEMBER_ID }),
    );
    expect(result.membership).toEqual({
      memberToken: "b".repeat(64),
      role: "guest",
      collaborationAuthorized: true,
    });
  });

  it("reports the seat honestly when the collaboration grant does not run", async () => {
    storeHarness.rpc.mockResolvedValue({
      data: { outcome: "saved", is_update: false, member_id: MEMBER_ID },
      error: null,
    });
    storeHarness.from.mockImplementation((table: string) => table === "plan_crew_members"
      ? { update: () => { throw new Error("offline"); } }
      : queryWithRows([]));

    const result = await supabaseRsvpStore.upsert(PLAN_ID, SUBMITTER_HASH, "Priya", "going");

    expect(result.membership).toMatchObject({ role: "guest", collaborationAuthorized: false });
  });

  it("grants nothing for a Maybe", async () => {
    storeHarness.rpc.mockResolvedValue({
      data: { outcome: "saved", is_update: true, member_id: null },
      error: null,
    });

    const result = await supabaseRsvpStore.upsert(PLAN_ID, SUBMITTER_HASH, "Priya", "maybe");

    expect(result.membership).toBeNull();
    expect(storeHarness.from).not.toHaveBeenCalledWith("plan_crew_members");
  });

  it("maps an atomic crew-full result without writing a split RSVP", async () => {
    storeHarness.rpc.mockResolvedValue({
      data: { outcome: "crew_full", is_update: false, member_id: null },
      error: null,
    });

    await expect(
      supabaseRsvpStore.upsert(PLAN_ID, SUBMITTER_HASH, "Priya", "going"),
    ).rejects.toBeInstanceOf(PlanCrewFullError);
    expect(storeHarness.from).not.toHaveBeenCalled();
  });

  it.each([
    ["host", PlanHostCannotRsvpError],
    ["forbidden", PlanInviteMembershipMismatchError],
  ] as const)("maps an account reply's %s outcome to its typed refusal", async (outcome, refusal) => {
    storeHarness.rpc.mockResolvedValue({ data: { outcome }, error: null });

    await expect(
      supabaseRsvpStore.upsert(PLAN_ID, SUBMITTER_HASH, "@priya", "going", undefined, "user-priya"),
    ).rejects.toBeInstanceOf(refusal);
    expect(storeHarness.rpc).toHaveBeenCalledWith("save_plan_account_invite_reply", expect.objectContaining({ p_user_id: "user-priya" }));
  });

  it("answers the host's own reply as the host before 0311 is applied, when the function says forbidden", async () => {
    storeHarness.rpc.mockResolvedValue({ data: { outcome: "forbidden" }, error: null });
    planHost.userId = "user-host";

    await expect(
      supabaseRsvpStore.upsert(PLAN_ID, SUBMITTER_HASH, "@host", "going", undefined, "user-host"),
    ).rejects.toBeInstanceOf(PlanHostCannotRsvpError);
  });

  it("removes an RSVP and its linked non-host membership in one RPC", async () => {
    storeHarness.rpc.mockResolvedValue({ data: "removed", error: null });

    await supabaseRsvpStore.remove(
      PLAN_ID,
      "30000000-0000-4000-8000-000000000003",
    );

    expect(storeHarness.rpc).toHaveBeenCalledWith(
      "remove_plan_invite_rsvp_membership_atomic",
      {
        p_plan_id: PLAN_ID,
        p_rsvp_id: "30000000-0000-4000-8000-000000000003",
      },
    );
    expect(storeHarness.from).not.toHaveBeenCalled();
  });
});
