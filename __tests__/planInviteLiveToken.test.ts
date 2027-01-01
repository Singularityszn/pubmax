// @vitest-environment jsdom

// Battle test M04: "New link" retired the invite token while the Send on
// WhatsApp href beside it still carried the old one, so a host who shared
// straight after rotating sent a link the server already refuses. One live
// token per Plan is the fix, and this is its contract.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPlanInviteToken,
  ensurePlanInviteToken,
  parsePlanInviteTokenSnapshot,
  planInviteTokenEvent,
  readPlanInviteTokenSnapshot,
  refreshPlanInviteToken,
  refreshRepeatInvite,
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

  it("drops the previous link on a tab signal and accepts only this tab's member read", async () => {
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn(() => pending.promise));
    vi.stubGlobal("BroadcastChannel", undefined);
    writePlanInviteToken(PLAN, FIRST);
    const watcher = watchInviteRotations(PLAN, vi.fn());
    const announce = (id: string) => window.dispatchEvent(new StorageEvent("storage", {
      key: planInviteTokenEvent(id), newValue: "rotated", storageArea: localStorage,
    }));
    try {
      announce("other");
      expect(snapshot().token).toBe(FIRST);
      announce(PLAN);
      expect(snapshot().token).toBeNull();
      const fresh = ensurePlanInviteToken(PLAN);
      pending.resolve(Response.json({ inviteToken: ROTATED }));
      await expect(fresh).resolves.toBe(ROTATED);
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      watcher.close();
    }
    announce(PLAN);
    expect(snapshot().token).toBe(ROTATED);
  });

  it("retires the new page's copy if an earlier rotation finishes after returning", async () => {
    const pending = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", vi.fn(() => pending.promise));
    const left = watchInviteRotations(PLAN, vi.fn());
    const rotating = left.rotate();
    left.close();
    writePlanInviteToken(PLAN, FIRST);
    const changed = vi.fn();
    const back = watchInviteRotations(PLAN, changed);
    try {
      const canShare = back.capture();
      expect(canShare()).toBe(true);
      pending.resolve(Response.json({ inviteToken: ROTATED }));
      await rotating;
      expect(canShare()).toBe(false);
      expect(changed).toHaveBeenCalledOnce();
      expect(snapshot().token).toBeNull();
    } finally {
      back.close();
    }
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

  it("shares one request between the surfaces asking together", async () => {
    answerWith({ inviteToken: FIRST });
    const [a, b, c] = await Promise.all([
      refreshPlanInviteToken(PLAN),
      refreshPlanInviteToken(PLAN),
      ensurePlanInviteToken(PLAN),
    ]);
    expect([a, b, c]).toEqual([FIRST, FIRST, FIRST]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("limits a repeat invite to the same pub and instant without changing other share surfaces", async () => {
    const expected = { venueIds: ["venue-abc"], startTime: "2099-03-31T20:00:00+01:00" };
    const read = (draft: typeof expected) => refreshRepeatInvite(PLAN, draft).then(result => result?.token ?? null);
    const state = { inviteToken: FIRST, plan: { id: PLAN, status: "ready", startTime: "2099-03-31T19:00:00Z" }, stops: [{ venueId: "venue-abc" }] };
    answerWith(state);
    const results = await Promise.all([
      read(expected),
      read({ ...expected, venueIds: ["venue-other"] }),
      read({ ...expected, startTime: "2099-04-01T19:00:00Z" }),
      refreshPlanInviteToken(PLAN),
    ]);
    expect(results).toEqual([FIRST, null, null, FIRST]);
    expect(fetch).toHaveBeenCalledTimes(1);
    answerWith({ ...state, stops: [...state.stops, { venueId: "venue-other" }] });
    await expect(read(expected)).resolves.toBeNull();
    answerWith({ inviteToken: FIRST });
    await expect(read(expected)).resolves.toBeNull();
  });

  it("spends no second read once a token is held", async () => {
    answerWith({ inviteToken: FIRST });
    await refreshPlanInviteToken(PLAN);
    await expect(ensurePlanInviteToken(PLAN)).resolves.toBe(FIRST);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("separates a projection with no token from a read that did not run", async () => {
    answerWith({});
    await expect(refreshPlanInviteToken(PLAN)).resolves.toBeNull();
    expect(snapshot()).toEqual({ state: "missing", token: null });

    clearPlanInviteToken(PLAN);
    answerWith({ error: "Plans aren't working right now. Try again." }, false);
    await expect(refreshPlanInviteToken(PLAN)).resolves.toBeNull();
    expect(snapshot()).toEqual({ state: "unavailable", token: null });

    clearPlanInviteToken(PLAN);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await expect(refreshPlanInviteToken(PLAN)).resolves.toBeNull();
    expect(snapshot()).toEqual({ state: "unavailable", token: null });
  });

  it("re-asks after a read it could not run, rather than latching one blip for the page", async () => {
    // F-31: `unavailable` is not an answer about this Plan, so holding it
    // downgraded every share surface to a bare /plan/{id} link until a reload.
    answerWith({ error: "Plans aren't working right now. Try again." }, false);
    await expect(refreshPlanInviteToken(PLAN)).resolves.toBeNull();
    expect(snapshot()).toEqual({ state: "unavailable", token: null });

    answerWith({ inviteToken: FIRST });
    await expect(ensurePlanInviteToken(PLAN)).resolves.toBe(FIRST);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(snapshot()).toEqual({ state: "ready", token: FIRST });
  });

  it("spends no second read on a projection that answered with no token", async () => {
    answerWith({});
    await expect(refreshPlanInviteToken(PLAN)).resolves.toBeNull();
    expect(snapshot()).toEqual({ state: "missing", token: null });

    answerWith({ inviteToken: FIRST });
    await expect(ensurePlanInviteToken(PLAN)).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("re-asks after a clear rather than sharing a token it no longer holds", async () => {
    answerWith({ inviteToken: FIRST });
    await refreshPlanInviteToken(PLAN);
    clearPlanInviteToken(PLAN);
    expect(snapshot()).toEqual({ state: "unknown", token: null });

    answerWith({ inviteToken: ROTATED });
    await expect(ensurePlanInviteToken(PLAN)).resolves.toBe(ROTATED);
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

it("shares a repeat only while the whole ordered route and instant still match", async () => {
  const startTime = new Date(Date.now() + 86400000).toISOString();
  const state = (status: string) => ({ inviteToken: FIRST, plan: { id: PLAN, startTime, status }, stops: [{ venueId: "a" }, { venueId: "b" }] });
  answerWith(state("ready"));
  const read = (venueIds: string[], at = startTime) => refreshRepeatInvite(PLAN, { venueIds, startTime: at }).then(result => result?.token ?? null);
  expect(await Promise.all([read(["a", "b"]), read(["b", "a"]), read(["a"]), read(["a", "b"], "2027-01-01T20:00Z")]))
    .toEqual([FIRST, null, null, null]);
  expect(fetch).toHaveBeenCalledOnce();

  window.addEventListener(planInviteTokenEvent(PLAN), () => writePlanInviteToken(PLAN, ROTATED), { once: true });
  expect(await Promise.all([read(["a", "b"]), refreshPlanInviteToken(PLAN)])).toEqual([null, null]);
  expect(snapshot()).toEqual({ state: "ready", token: ROTATED });
  for (const status of ["abandoned", "completed", "active"]) {
    answerWith(state(status));
    expect(await read(["a", "b"])).toBeNull();
  }
});
