// @vitest-environment jsdom

// Battle test M04: "New link" retired the invite token while the Send on
// WhatsApp href beside it still carried the old one, so a host who shared
// straight after rotating sent a link the server already refuses. One live
// token per Plan is the fix, and this is its contract.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPlanInviteToken,
  parsePlanInviteTokenSnapshot,
  planInviteTokenEvent,
  readPlanInviteTokenSnapshot,
  refreshPlanInviteToken,
  watchInviteRotations,
  writePlanInviteToken,
} from "@/lib/planInviteTokenClient";
import { setProviderIdentity } from "@/lib/authProviderRevision";

const PLAN = "6a7d6f2e-0c1a-4c4b-9c3d-1f2a3b4c5d6e";
const FIRST = "693fb655a1c34e7d8b0f2a1c4d5e6f70";
const ROTATED = "66a573f7b2d84f6ea1c3b5d7e9f0a1b2";

function snapshot() {
  return parsePlanInviteTokenSnapshot(readPlanInviteTokenSnapshot(PLAN));
}

function answerWith(body: unknown, ok = true): void {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok,
      status: ok ? 200 : 503,
      json: async () => body,
      body: null,
    } as unknown as Response),
  );
}

beforeEach(() => {
  clearPlanInviteToken(PLAN);
});

afterEach(() => {
  clearPlanInviteToken(PLAN);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the live invite token", () => {
  it("tells every watcher the moment a rotate writes the new token", () => {
    const heard: string[] = [];
    const listener = () => heard.push(readPlanInviteTokenSnapshot(PLAN));
    window.addEventListener(planInviteTokenEvent(PLAN), listener);

    writePlanInviteToken(PLAN, FIRST);
    writePlanInviteToken(PLAN, ROTATED);

    window.removeEventListener(planInviteTokenEvent(PLAN), listener);
    expect(heard).toEqual([`ready|${FIRST}`, `ready|${ROTATED}`]);
    expect(snapshot()).toEqual({ state: "ready", token: ROTATED });
  });

  it("reads the token from the capability-gated projection", async () => {
    answerWith({ inviteToken: FIRST });
    await expect(refreshPlanInviteToken(PLAN)).resolves.toBe(FIRST);
    expect(snapshot()).toEqual({ state: "ready", token: FIRST });
  });

  it("retires every copy and holds no token when the viewer changes during a rotation", async () => {
    const sent = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn(() => { sent.resolve(); return pending.promise; }));
    vi.stubGlobal("BroadcastChannel", undefined);
    const notices: string[] = [];
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key, value) => { notices.push(`${key}=${value}`); });
    writePlanInviteToken(PLAN, FIRST);
    const issuing = watchInviteRotations(PLAN, vi.fn());
    const changed = vi.fn();
    const other = watchInviteRotations(PLAN, changed);
    try {
      const rotating = issuing.rotate();
      await sent.promise;
      setProviderIdentity("supabase", "rotation-next-viewer");
      pending.resolve(Response.json({ inviteToken: ROTATED }));
      await expect(rotating).resolves.toEqual({ state: "unconfirmed" });
      expect(changed).toHaveBeenCalledOnce();
      expect(notices).toEqual([`${planInviteTokenEvent(PLAN)}=rotated`]);
      expect(readPlanInviteTokenSnapshot(PLAN)).not.toContain(ROTATED);
    } finally {
      setProviderIdentity("supabase", null);
      issuing.close();
      other.close();
    }
  });

  it("ignores an invite read that finishes after removal or rotation", async () => {
    answerWith({ inviteToken: FIRST });
    const departing = refreshPlanInviteToken(PLAN);
    clearPlanInviteToken(PLAN);
    await expect(departing).resolves.toBeNull();
    expect(snapshot()).toEqual({ state: "unknown", token: null });

    const older = refreshPlanInviteToken(PLAN);
    writePlanInviteToken(PLAN, ROTATED);
    await expect(older).resolves.toBeNull();
    expect(snapshot()).toEqual({ state: "ready", token: ROTATED });
  });
});
