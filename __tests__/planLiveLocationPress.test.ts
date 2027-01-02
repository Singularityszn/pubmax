// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setProviderIdentity } from "@/lib/authProviderRevision";
import { renewLocationWatches, watchCurrentPosition } from "@/lib/mapLocationExposure";
import { liveShareSnapshot, reconcileLiveLocationShare, startLiveLocationShare, stopLiveLocationShare } from "@/lib/planLiveLocationShare";

vi.mock("@/lib/authClient", () => ({ getAccessToken: vi.fn(async () => "crew-account-token") }));

const NIGHT_OVER = { visibility: "member" as const, live: false, sharing: false, endsAt: null, people: [] };
const SEAT = { planId: "11111111-1111-4111-8111-111111111111", via: "plan" as const };
const request = vi.fn(async () => new Response("{}"));

let onFix: PositionCallback;
let onError: PositionErrorCallback;
const watchPosition = vi.fn((success: PositionCallback, error: PositionErrorCallback) => {
  onFix = success;
  onError = error;
  return 7;
});
const clearWatch = vi.fn();
const fix = () =>
  onFix({ coords: { latitude: 51.5, longitude: -0.1, accuracy: 9.6 }, timestamp: Date.now() } as GeolocationPosition);

async function pressNearMe(during?: () => void) {
  renewLocationWatches();
  during?.();
  await Promise.resolve();
}

beforeEach(async () => {
  vi.stubGlobal("document", { visibilityState: "visible" });
  setProviderIdentity("supabase", "sharer");
  startLiveLocationShare(SEAT, {
    geolocation: { watchPosition, clearWatch, getCurrentPosition: vi.fn() } as unknown as Geolocation,
    request,
  });
  fix();
  await vi.waitFor(() => expect(liveShareSnapshot(SEAT.planId).status).toBe("on"));
});

afterEach(async () => {
  vi.useRealTimers();
  await stopLiveLocationShare(SEAT, { request });
  setProviderIdentity("supabase", null);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("starts one watch again when two requests come in one turn", async () => {
  await pressNearMe(renewLocationWatches);
  expect(watchPosition).toHaveBeenCalledTimes(2);
});

it("does not ask again for a watch that was refused", async () => {
  await stopLiveLocationShare(SEAT, { request });
  watchCurrentPosition(vi.fn(), null, undefined, { watchPosition, clearWatch } as unknown as Geolocation);
  onError({ code: 1 } as GeolocationPositionError);
  await pressNearMe();
  expect(watchPosition).toHaveBeenCalledTimes(2);
});

it("keeps sharing through ten Near me presses and sends nothing more", async () => {
  for (let press = 0; press < 10; press += 1) {
    await pressNearMe();
    fix();
  }
  expect(watchPosition).toHaveBeenCalledTimes(11);
  expect(clearWatch).toHaveBeenCalledTimes(10);
  expect(request).toHaveBeenCalledTimes(1);
  expect(liveShareSnapshot(SEAT.planId).status).toBe("on");
});

it.each([
  ["Stop", () => { void stopLiveLocationShare(SEAT, { request }); }],
  ["a sign-out", () => setProviderIdentity("supabase", null)],
  ["the end of the night", () => reconcileLiveLocationShare(SEAT, NIGHT_OVER)],
  ["a refusal", () => onError({ code: 1 } as GeolocationPositionError)],
])("%s during a press ends the share, and no later press starts it again", async (_name, end) => {
  await pressNearMe(end);
  await pressNearMe();
  expect(watchPosition).toHaveBeenCalledTimes(1);
});

it("keeps a still phone fresh with one send a minute, until Stop", async () => {
  vi.useFakeTimers();
  await stopLiveLocationShare(SEAT, { request });
  request.mockClear();
  const slow = vi.fn(() => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response("{}")), 300)));
  startLiveLocationShare(SEAT, {
    geolocation: { watchPosition: (...watch: Parameters<typeof watchPosition>) => { const id = watchPosition(...watch); setTimeout(fix, 100); return id; }, clearWatch } as unknown as Geolocation,
    request: slow,
  });
  await vi.advanceTimersByTimeAsync(5 * 60_400);
  expect(slow).toHaveBeenCalledTimes(5);
  const stopped = stopLiveLocationShare(SEAT);
  await vi.advanceTimersByTimeAsync(300);
  await stopped;
  slow.mockClear();
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(slow).not.toHaveBeenCalled();
});

it.each([
  ["Stop while a send is open", {}, (): unknown => stopLiveLocationShare(SEAT, { request })],
  ["a send answered with the end of the night", NIGHT_OVER, (): unknown => undefined],
])("%s leaves no timer and no watch", async (_name, answer, end) => {
  vi.useFakeTimers();
  await stopLiveLocationShare(SEAT, { request });
  let respond!: (response: Response) => void;
  startLiveLocationShare(SEAT, {
    geolocation: { watchPosition, clearWatch } as unknown as Geolocation,
    request: (_seat, method) => method === "PUT" ? new Promise((resolve) => { respond = resolve; }) : request(),
  });
  fix();
  await end();
  respond(new Response(JSON.stringify(answer)));
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
  await pressNearMe();
  expect(watchPosition).toHaveBeenCalledTimes(clearWatch.mock.calls.length);
});
