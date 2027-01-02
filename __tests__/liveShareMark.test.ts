// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { setProviderIdentity } from "@/lib/authProviderRevision";
import { warnOfLiveSharesLeft } from "@/lib/liveLocationDeparture";
import { liveShareSnapshot, liveSharesLeftLive, startLiveLocationShare, stopLiveLocationShare } from "@/lib/planLiveLocationShare";

const SEAT = { planId: "11111111-1111-4111-8111-111111111111", via: "plan" as const };

function fakeGeolocation() {
  let onFix: PositionCallback = () => {};
  const watchPosition = vi.fn((success: PositionCallback) => { onFix = success; return 7; });
  return {
    geolocation: { watchPosition, clearWatch: vi.fn() } as unknown as Geolocation,
    watchPosition,
    fix: (latitude: number, longitude: number) => onFix({ coords: { latitude, longitude, accuracy: 9 }, timestamp: 0 } as GeolocationPosition),
  };
}

const fakeRoute = () => ({ request: vi.fn<(seat: unknown, method: string) => Promise<Response>>(async () => new Response("{}")) });

afterEach(async () => {
  await stopLiveLocationShare(SEAT, { request: fakeRoute().request });
});

describe("the note of a running share", () => {
  it("sends no position once another tab has asked for the Stop", async () => {
    const geo = fakeGeolocation();
    const route = fakeRoute();
    let now = 1_000_000;
    startLiveLocationShare(SEAT, { geolocation: geo.geolocation, request: route.request, now: () => now });
    geo.fix(51.5, -0.13);
    await vi.waitFor(() => expect(liveShareSnapshot(SEAT.planId).status).toBe("on"));
    const puts = () => route.request.mock.calls.filter(([, method]) => method === "PUT").length;
    const before = puts();
    now += 60_000;
    // The note changed in storage, and this tab has not had its event yet.
    const notes = JSON.parse(localStorage.getItem("pubmax_live_share")!) as object[];
    localStorage.setItem("pubmax_live_share", JSON.stringify(notes.map((row) => ({ ...row, stopAsked: true }))));
    geo.fix(51.51, -0.14);
    await vi.waitFor(() => expect(liveShareSnapshot(SEAT.planId).status).toBe("off"));
    expect(puts()).toBe(before);
  });

  it("starts nothing when a fuller device keeps the old note", () => {
    const geo = fakeGeolocation();
    const old = { planId: SEAT.planId, via: "plan", stopAsked: false, held: false, endsAt: new Date(Date.now() + 60_000).toISOString() };
    localStorage.setItem("pubmax_live_share", JSON.stringify([old]));
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    startLiveLocationShare(SEAT, { geolocation: geo.geolocation, request: fakeRoute().request, endsAt: new Date(Date.now() + 3_600_000).toISOString() });
    full.mockRestore();
    expect(liveShareSnapshot(SEAT.planId).status).toBe("unstored");
    expect(geo.watchPosition).not.toHaveBeenCalled();
  });

  it("warns the next account only when no tab's Stop went through", async () => {
    const share = { geolocation: fakeGeolocation().geolocation, request: async () => new Response("{}", { status: 401 }), endsAt: new Date(Date.now() + 3_600_000).toISOString() };
    for (const [confirmedElsewhere, warnings] of [[true, 0], [false, 1]] as const) {
      setProviderIdentity("supabase", `tab-${warnings}-a`);
      startLiveLocationShare(SEAT, share);
      await stopLiveLocationShare(SEAT);
      if (confirmedElsewhere) localStorage.removeItem("pubmax_live_share");
      setProviderIdentity("supabase", `tab-${warnings}-b`);
      expect(liveSharesLeftLive()).toHaveLength(warnings);
    }
  });

  it("writes the warning on a full device once the note has gone", () => {
    const note = JSON.stringify([{ planId: SEAT.planId, via: "plan", stopAsked: true, held: true, endsAt: new Date(Date.now() + 60_000).toISOString() }]);
    const stored = new Map([["pubmax_live_share", note]]);
    warnOfLiveSharesLeft({
      getItem: (key) => stored.get(key) ?? null,
      removeItem: (key) => { stored.delete(key); },
      setItem: (key, value) => {
        if (stored.has("pubmax_live_share")) throw new DOMException("full", "QuotaExceededError");
        stored.set(key, value);
      },
    });
    expect(stored.get("pubmax_live_share_left")).toContain(SEAT.planId);
  });

  it("keeps a new account's share when the last account's warning runs out", async () => {
    vi.useFakeTimers();
    setProviderIdentity("supabase", "left-a");
    const geo = fakeGeolocation();
    const refused = { request: async () => new Response("{}", { status: 503 }) };
    startLiveLocationShare(SEAT, { geolocation: geo.geolocation, ...refused, endsAt: new Date(Date.now() + 10_000).toISOString() });
    await stopLiveLocationShare(SEAT);
    setProviderIdentity("supabase", "left-b");
    localStorage.removeItem("pubmax_live_share");
    expect(liveSharesLeftLive()).toHaveLength(1);
    startLiveLocationShare(SEAT, { geolocation: geo.geolocation, request: fakeRoute().request, endsAt: new Date(Date.now() + 3_600_000).toISOString() });
    await vi.advanceTimersByTimeAsync(11_000);
    expect(liveSharesLeftLive()).toHaveLength(0);
    expect(liveShareSnapshot(SEAT.planId).status).toBe("asking");
    vi.useRealTimers();
  });
});
