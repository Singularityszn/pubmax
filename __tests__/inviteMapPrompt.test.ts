import { describe, expect, it, vi } from "vitest";

import {
  applyInviteRsvpCapability,
  postInviteRsvp,
  submitInviteRsvpAtMembershipBoundary,
} from "@/components/plan/PlanInviteRsvp";
import {
  savedRsvpRow,
} from "@/lib/planInvite";
import {
  parsePlanCapabilitySnapshot,
  readPlanCapabilitySnapshot,
  writePlanCapability,
} from "@/lib/planSessionCapability";

describe("device RSVP memory", () => {
  const guest = (id: string, displayName: string) => ({ id, displayName, status: "going" as const });
  const list = (...guests: ReturnType<typeof guest>[]) => ({ counts: { going: guests.length, maybe: 0 }, guests });

  it("finds the new guest when two people share a first name", () => {
    const before = list(guest("first", "Priya"));
    const after = list(guest("second", "Priya"), guest("first", "Priya"));
    expect(savedRsvpRow(after, before, null, "Priya")?.id).toBe("second");
    expect(savedRsvpRow(after, before, "first", "Priya")?.id).toBe("first");
  });
});

describe("invite RSVP member capability", () => {
  it("does not send a reply after the account changes during session restoration", async () => {
    const { setProviderIdentity } = await import("@/lib/authProviderRevision");
    setProviderIdentity("supabase", "account-a");
    let finishRestore!: (value: null) => void;
    const restore = () => new Promise<null>((resolve) => { finishRestore = resolve; });
    const request = vi.fn(async () => new Response(null, { status: 200 }));
    const pending = submitInviteRsvpAtMembershipBoundary({
      planId: "plan-race", inviteToken: "classic-token", status: "going", currentToken: "", currentRole: null,
    }, restore, request);
    setProviderIdentity("supabase", "account-b");
    finishRestore(null);
    expect(await pending).toBeNull();
    expect(request).not.toHaveBeenCalled();
    setProviderIdentity("supabase", null);
  });

  it("clears another account's host capability and retries through the public invite route", async () => {
    (globalThis as { window?: unknown }).window = { dispatchEvent: () => undefined };
    writePlanCapability("plan-stale-host", { token: "stale-host-token", role: "host", collaborationAuthorized: true });
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "PLAN_MEMBER_SESSION_REVOKED" }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ summary: {} }), { status: 200 }));

    const result = await postInviteRsvp({
      planId: "plan-stale-host",
      inviteToken: "classic-token",
      status: "going",
      capability: { token: "stale-host-token", role: "host" },
    }, request);

    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "/api/plans/plan-stale-host/invite-rsvp",
      "/api/invite/classic-token/rsvp",
    ]);
    expect(result?.capability).toBeNull();
    expect(readPlanCapabilitySnapshot("plan-stale-host")).toBe("|0|");
    delete (globalThis as { window?: unknown }).window;
  });

  it("stores a Going guest capability without replacing an existing host", () => {
    (globalThis as { window?: unknown }).window = { dispatchEvent: () => undefined };
    applyInviteRsvpCapability("plan-going-guest", "going", null, {
      memberToken: "a".repeat(64),
      role: "guest",
      collaborationAuthorized: false,
    });
    expect(parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot("plan-going-guest"))).toMatchObject({
      token: "a".repeat(64),
      role: "guest",
      collaborationAuthorized: false,
    });

    writePlanCapability("plan-going-host", {
      token: "host-token",
      role: "host",
      collaborationAuthorized: true,
    });
    expect(applyInviteRsvpCapability("plan-going-host", "going", "host", {
      memberToken: "b".repeat(64),
      role: "guest",
      collaborationAuthorized: false,
    })).toBe(false);
    expect(parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot("plan-going-host"))).toMatchObject({
      token: "host-token",
      role: "host",
    });
    delete (globalThis as { window?: unknown }).window;
  });
});
