import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import InviteMapLink from "@/components/plan/InviteMapLink";
import {
  applyInviteRsvpCapability,
  inviteCrewCommittedReceipt,
  postInviteRsvp,
  resolveInviteRsvpSubmitCapability,
  submitInviteRsvpAtMembershipBoundary,
} from "@/components/plan/PlanInviteRsvp";
import {
  inviteRsvpDeviceKey,
  keepDeviceRsvp,
  readDeviceRsvp,
  savedRsvpRow,
} from "@/lib/planInvite";
import {
  parsePlanCapabilitySnapshot,
  PlanSessionUnavailableError,
  readPlanCapabilitySnapshot,
  writePlanCapability,
} from "@/lib/planSessionCapability";

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map<string, string>(Object.entries(seed));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
  };
}

describe("InviteMapLink", () => {
  const link = (venueIds: string[]) => renderToStaticMarkup(createElement(InviteMapLink, { venueIds }));

  it("opens the only stop on the map, and nothing without a stop", () => {
    expect(link([" venue-1 "])).toContain('href="/map?sel=venue-1"');
    expect(link([" "])).toBe("");
  });
});

describe("device RSVP memory", () => {
  const guest = (id: string, displayName: string) => ({ id, displayName, status: "going" as const });
  const list = (...guests: ReturnType<typeof guest>[]) => ({ counts: { going: guests.length, maybe: 0 }, guests });

  it("remembers the latest reply for each plan", () => {
    const storage = memoryStorage();
    expect(readDeviceRsvp("plan-1", storage)).toBeNull();
    keepDeviceRsvp("plan-1", storage, "declined");
    expect(readDeviceRsvp("plan-1", storage)).toBe("declined");
    keepDeviceRsvp("plan-1", storage, "guest-1");
    expect(readDeviceRsvp("plan-1", storage)).toBe("guest-1");
    expect(readDeviceRsvp("plan-2", storage)).toBeNull();
  });

  it("reads nothing from an older build's bare mark or from denied storage", () => {
    const denied = {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("denied"); },
    };
    expect(readDeviceRsvp("plan-1", memoryStorage({ [inviteRsvpDeviceKey("plan-1")]: "1" }))).toBeNull();
    expect(readDeviceRsvp("plan-1", denied)).toBeNull();
    expect(() => keepDeviceRsvp("plan-1", denied, "guest-1")).not.toThrow();
    expect(readDeviceRsvp("plan-1", null)).toBeNull();
    expect(readDeviceRsvp("   ", memoryStorage())).toBeNull();
  });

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

  it("waits for HttpOnly session restoration before choosing the RSVP route", async () => {
    let finishRestore: ((value: { token: string; role: "host"; collaborationAuthorized: true }) => void) | undefined;
    const restore = () => new Promise<{ token: string; role: "host"; collaborationAuthorized: true }>((resolve) => {
      finishRestore = resolve;
    });
    let settled = false;

    const pending = resolveInviteRsvpSubmitCapability("plan-host-race", "", null, restore)
      .finally(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    finishRestore?.({ token: "__pubmax_http_only_plan_session__", role: "host", collaborationAuthorized: true });

    await expect(pending).resolves.toEqual({
      token: "__pubmax_http_only_plan_session__",
      role: "host",
    });
  });

  it("does not request either RSVP route when HttpOnly session restoration is unavailable", async () => {
    const restore = async () => {
      throw new PlanSessionUnavailableError();
    };
    const request = vi.fn(async () => new Response(null, { status: 200 }));

    let failure: unknown;
    try {
      await submitInviteRsvpAtMembershipBoundary({
        planId: "plan-session-down",
        inviteToken: "classic-token",
        status: "going",
        currentToken: "",
        currentRole: null,
      }, restore, request);
    } catch (error) {
      failure = error;
    }

    expect(request).not.toHaveBeenCalled();
    expect(failure).toBeInstanceOf(PlanSessionUnavailableError);
  });

  it("clears a revoked guest capability and retries through the public invite route", async () => {
    (globalThis as { window?: unknown }).window = { dispatchEvent: () => undefined };
    writePlanCapability("plan-stale-guest", {
      token: "stale-guest-token",
      role: "guest",
      collaborationAuthorized: false,
    });
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "PLAN_MEMBER_SESSION_REVOKED" }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ summary: {} }), { status: 200 }));

    const result = await postInviteRsvp({
      planId: "plan-stale-guest",
      inviteToken: "classic-token",
      status: "going",
      capability: { token: "stale-guest-token", role: "guest" },
    }, request);

    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "/api/plans/plan-stale-guest/invite-rsvp",
      "/api/invite/classic-token/rsvp",
    ]);
    // The account answers for the reply: no typed name and no device id go with it.
    expect(request.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)))).toEqual([
      { status: "going", inviteToken: "classic-token", memberToken: "stale-guest-token" },
      { status: "going" },
    ]);
    expect(result?.capability).toBeNull();
    expect(readPlanCapabilitySnapshot("plan-stale-guest")).toBe("|0|");
    delete (globalThis as { window?: unknown }).window;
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

  it("does not retry a revoked RSVP after the account changes while reading the error", async () => {
    const { setProviderIdentity } = await import("@/lib/authProviderRevision");
    setProviderIdentity("supabase", "account-a");
    let finish!: (value: unknown) => void;
    const response = new Response(null, { status: 403 });
    vi.spyOn(response, "clone").mockReturnValue({ json: () => new Promise((resolve) => { finish = resolve; }) } as Response);
    const request = vi.fn(async () => response);
    const pending = postInviteRsvp({ planId: "plan-race", inviteToken: "classic-token", status: "going", capability: { token: "guest", role: "guest" } }, request);
    await Promise.resolve();
    setProviderIdentity("supabase", "account-b");
    finish({ code: "PLAN_MEMBER_SESSION_REVOKED" });
    expect(await pending).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    setProviderIdentity("supabase", null);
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

  it("stores the collaborating capability a Going RSVP now brings, and refuses a malformed one", () => {
    (globalThis as { window?: unknown }).window = { dispatchEvent: () => undefined };
    expect(applyInviteRsvpCapability("plan-going-crew", "going", null, {
      memberToken: "c".repeat(64),
      role: "guest",
      collaborationAuthorized: true,
    })).toBe(true);
    expect(parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot("plan-going-crew"))).toMatchObject({
      token: "c".repeat(64),
      role: "guest",
      collaborationAuthorized: true,
    });
    expect(applyInviteRsvpCapability("plan-going-bad", "going", null, {
      memberToken: "d".repeat(64),
      role: "guest",
      collaborationAuthorized: "yes",
    })).toBe(false);
    delete (globalThis as { window?: unknown }).window;
  });

  it("reads the crew-night receipt only when every signed prop is present", () => {
    expect(inviteCrewCommittedReceipt({ deliveryToken: "t", participants: 2, routeReady: true }))
      .toEqual({ deliveryToken: "t", participants: 2, routeReady: true });
    expect(inviteCrewCommittedReceipt("t")).toBeNull();
    expect(inviteCrewCommittedReceipt({ deliveryToken: "t", participants: 2 })).toBeNull();
    expect(inviteCrewCommittedReceipt({ deliveryToken: "", participants: 2, routeReady: false })).toBeNull();
    expect(inviteCrewCommittedReceipt(undefined)).toBeNull();
  });

  it("clears a revoked guest capability on Maybe but keeps a host capability", () => {
    (globalThis as { window?: unknown }).window = { dispatchEvent: () => undefined };
    writePlanCapability("plan-maybe-guest", {
      token: "guest-token",
      role: "guest",
      collaborationAuthorized: false,
    });
    applyInviteRsvpCapability("plan-maybe-guest", "maybe", "guest", {});
    expect(readPlanCapabilitySnapshot("plan-maybe-guest")).toBe("|0|");

    writePlanCapability("plan-maybe-host", {
      token: "host-token",
      role: "host",
      collaborationAuthorized: true,
    });
    applyInviteRsvpCapability("plan-maybe-host", "maybe", "host", {});
    expect(parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot("plan-maybe-host"))).toMatchObject({
      token: "host-token",
      role: "host",
    });
    delete (globalThis as { window?: unknown }).window;
  });
});
