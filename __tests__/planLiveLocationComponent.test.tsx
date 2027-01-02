// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Map as LiveMap } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MapLiveOverlays from "@/components/map/liveOverlays/MapLiveOverlays";
import "@/components/map/findMapNight";
import MapWalkCameraControl from "@/components/map/MapWalkCameraControl";
import PlanLiveLocation from "@/components/plan/PlanLiveLocation";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { rememberLiveLocationNight } from "@/lib/liveLocationNight";
import { writeActivePlan } from "@/lib/activePlan";
import { adoptLiveShareMarks } from "@/lib/liveShareMark";
import { bindDeviceAccountOwner, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { stopLiveLocationBeforeAccountDeparture } from "@/lib/liveLocationDeparture";
import { liveShareCrewStopSeat, liveShareSnapshot, liveSharesLeftLive, startLiveLocationShare, stopLiveLocationShare } from "@/lib/planLiveLocationShare";

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => createElement("a", { href }, children),
}));
// Back to Night mode is for a signed-in seat.
vi.mock("@/components/plan/useGuestPlans", async (original) => ({
  ...await original<typeof import("@/components/plan/useGuestPlans")>(), useAccountlessSeat: () => false,
}));
vi.mock("@/components/map/lazyPanel", async () => {
  const { default: Layer } = await import("@/components/map/liveOverlays/CrewLiveLocationLayer");
  const { default: Stops } = await import("@/components/map/liveOverlays/LiveShareStops");
  return { floatingFailure: () => () => null, lazyPanel: (load: () => unknown) => String(load).includes("LiveShareStops") ? Stops : Layer };
});
vi.mock("@/components/ui/button", () => ({
  Button: ({ ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) => {
    delete props.variant;
    return createElement("button", props);
  },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SEAT = { planId: "11111111-1111-4111-8111-111111111111", via: "plan" as const, memberToken: "seat-a" };
let root: Root;
let container: HTMLDivElement;
let sharing: boolean;
let watch: ReturnType<typeof vi.fn>;
let clearWatch: ReturnType<typeof vi.fn>;
let fix: PositionCallback;
let fail: PositionErrorCallback | null | undefined;
let fetcher: ReturnType<typeof vi.fn>;

function view() {
  return { visibility: "member", live: true, sharing, endsAt: new Date(Date.now() + 60_000).toISOString(), people: [] };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  setProviderIdentity("supabase", "component-owner-a");
  sharing = false;
  watch = vi.fn((success: PositionCallback, error?: PositionErrorCallback | null) => { fix = success; fail = error; return 7; });
  clearWatch = vi.fn();
  vi.stubGlobal("navigator", {
    geolocation: { watchPosition: watch, clearWatch, getCurrentPosition: vi.fn() },
    permissions: { query: vi.fn(async () => ({ state: "granted" })) },
  });
  fetcher = vi.fn(async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "PUT") sharing = true;
    if (init?.method === "DELETE") sharing = false;
    return Response.json(view());
  });
  vi.stubGlobal("fetch", fetcher);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  await stopLiveLocationShare(SEAT, { request: async () => Response.json({}) });
  setProviderIdentity("supabase", null);
  localStorage.clear();
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function mountPlan(ownerKey = "owner-a") {
  await act(async () => root.render(createElement(PlanLiveLocation, { seat: SEAT, ownerKey })));
}

async function click(label: string) {
  const button = Array.from(container.querySelectorAll("button")).find((node) => node.textContent === label);
  if (!button) throw new Error(`Missing button: ${label}`);
  await act(async () => button.click());
}

describe("live location consent at the account boundary", () => {
  it("offers off-screen friends only on the crew link and moves once on request without sharing", async () => {
    const mate = { memberId: "a", name: "Bea", latitude: 51.482, longitude: 0.008, updatedAt: new Date().toISOString() };
    const people = [mate, { ...mate, memberId: "b", name: "Eli", latitude: 51.461, longitude: -0.303,
      updatedAt: new Date(Date.now() - 240_000).toISOString() }];
    fetcher.mockImplementation(async () => Response.json({ ...view(), people }));
    await mountPlan();
    const link = container.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("/map?src=plan#crew");
    const onCrewFocus = vi.fn();
    const cameraForBounds = vi.fn(() => ({ center: { lng: -0.1475, lat: 51.4715 }, zoom: 9 }));
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 390, 844));
    const map = {
      on: vi.fn(), off: vi.fn(), getContainer: () => container, getBearing: () => 4,
      project: () => ({ x: -900, y: 340 }), getMaxBounds: () => null, cameraForBounds,
    } as unknown as LiveMap;
    history.replaceState(null, "", link.href);
    try {
      const props = { map, sunChaserOn: false, venues: [], drink: "beer" as const, onCrewFocus };
      await act(async () => root.render(createElement(MapLiveOverlays, props)));
      expect(document.body.textContent).toContain("Last seen 4 min ago");
      expect(onCrewFocus).not.toHaveBeenCalled();
      const visibility = vi.spyOn(document, "visibilityState", "get");
      visibility.mockReturnValue("hidden");
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      expect(document.body.textContent).not.toContain("Bea");
      visibility.mockReturnValue("visible");
      fetcher.mockRejectedValueOnce(new Error("offline"));
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      expect(document.body.textContent).toContain("Couldn’t load locations");
      expect(document.body.textContent).not.toContain("Show everyone");
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      visibility.mockRestore();
      const showAll = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Show everyone");
      await act(async () => showAll!.click());
      expect(cameraForBounds).toHaveBeenCalledWith([[-0.303, 51.461], [0.008, 51.482]], expect.objectContaining({ maxZoom: 16 }));
      expect(onCrewFocus).toHaveBeenCalledWith({ center: [-0.1475, 51.4715], zoom: 9 });
      expect(location.hash).toBe("");
      people[0]!.longitude = 0.23;
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(onCrewFocus).toHaveBeenCalledTimes(1);
      expect(document.body.textContent).toBe("");
      expect(watch).not.toHaveBeenCalled();
      expect(fetcher.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
    } finally {
      history.replaceState(null, "", "/");
    }
  });

  it("removes the dots when the private read expires before the next refresh", async () => {
    const mate = { memberId: "a", name: "Bea", latitude: 51.482, longitude: 0.008, updatedAt: new Date().toISOString() };
    const endsAt = new Date(Date.now() + 5_000).toISOString();
    fetcher.mockImplementation(async () => Response.json({ ...view(), endsAt, people: [mate] }));
    rememberLiveLocationNight({ planId: SEAT.planId, via: SEAT.via, endsAt: view().endsAt });
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 390, 844));
    const map = {
      on: vi.fn(), off: vi.fn(), getContainer: () => container, project: () => ({ x: 195, y: 340 }),
    } as unknown as LiveMap;
    await act(async () => root.render(createElement(MapLiveOverlays, { map, sunChaserOn: false, venues: [], drink: "beer" })));
    expect(container.textContent).toContain("Bea");
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(container.textContent).toBe("");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["plan", "map"])("registers a recovered %s share for departure without resuming", async (surface) => {
    sharing = true;
    const seat = { ...SEAT, via: "crew" as const };
    if (surface === "plan") {
      await act(async () => root.render(createElement(PlanLiveLocation, { seat, ownerKey: "owner-a" })));
      expect(container.textContent).toContain("Resume sharing");
      expect(container.textContent).toContain("Stop sharing");
    } else {
      rememberLiveLocationNight({ planId: seat.planId, via: seat.via, endsAt: view().endsAt });
      const map = { on: vi.fn(), off: vi.fn(), getContainer: () => container } as unknown as LiveMap;
      await act(async () => root.render(createElement(MapLiveOverlays, { map, sunChaserOn: false, venues: [], drink: "beer" })));
    }
    expect(liveShareCrewStopSeat()).toMatchObject({ planId: seat.planId, via: "crew" });
    await act(async () => stopLiveLocationBeforeAccountDeparture());
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
    expect(sharing).toBe(false);
    expect(watch).not.toHaveBeenCalled();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PUT")).toHaveLength(0);
  });

  it.each(["503", "offline"])("withholds Resume until an unconfirmed Stop succeeds after %s", async (failure) => {
    await mountPlan();
    await click("Share my location");
    await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    let finishStop!: () => void;
    let failStop = true;
    fetcher.mockImplementation(async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        if (failStop) {
          await new Promise<void>((resolve) => { finishStop = resolve; });
          if (failure === "offline") throw new Error("offline");
          return Response.json({}, { status: 503 });
        }
        sharing = false;
      }
      return Response.json(view());
    });
    await click("Stop sharing");
    expect(container.textContent).not.toContain("Resume");
    await act(async () => finishStop());
    expect(container.textContent).not.toContain("Resume");
    expect(container.textContent).toContain("Stop sharing");
    expect(watch).toHaveBeenCalledTimes(1);
    failStop = false;
    await click("Stop sharing");
    expect(sharing).toBe(false);
    await click("Share my location");
    expect(watch).toHaveBeenCalledTimes(2);
  });

  it("offers a fresh-tap retry after the first upload fails", async () => {
    await mountPlan();
    fetcher.mockImplementation(async (_input: unknown, init?: RequestInit) => init?.method === "PUT"
      ? Response.json({}, { status: 503 })
      : Response.json(view()));
    await click("Share my location");
    const firstTap = Date.now();
    await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(container.textContent).toContain("Resume sharing");
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    fetcher.mockImplementation(async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "PUT") sharing = true;
      return Response.json(view());
    });
    await click("Resume sharing");
    await act(async () => fix({ coords: { latitude: 51.6, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    const uploads = fetcher.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(uploads).toHaveLength(2);
    expect(JSON.parse(uploads[0]![1].body).startAt).toBe(firstTap);
    expect(JSON.parse(uploads[1]![1].body).startAt).toBe(firstTap + 1_000);
    expect(sharing).toBe(true);
    expect(container.textContent).toContain("Stop sharing");
  });

  it("keeps the known deadline after leaving the Plan without a GPS fix", async () => {
    await mountPlan();
    await click("Share my location");
    await act(async () => root.render(null));
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(liveShareSnapshot(SEAT.planId).status).toBe("ended");
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it.each(["plan", "map"])("ends the watch when an authorised %s read closes the night", async (surface) => {
    await mountPlan();
    await click("Share my location");
    await act(async () => fail?.({ code: 2 } as GeolocationPositionError));
    if (surface === "map") {
      const map = { on: vi.fn(), off: vi.fn(), getContainer: () => container } as unknown as LiveMap;
      await act(async () => root.render(createElement(MapLiveOverlays, { map, sunChaserOn: false, venues: [], drink: "beer" })));
    }
    fetcher.mockImplementation(async () => Response.json({ ...view(), live: false, sharing: false }));
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(liveShareSnapshot(SEAT.planId).status).toBe("ended");
    await act(async () => root.render(null));
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(watch).toHaveBeenCalledTimes(1);
    const otherSeat = { ...SEAT, planId: "22222222-2222-4222-8222-222222222222" };
    fetcher.mockImplementation(async () => Response.json(view()));
    await act(async () => root.render(createElement(PlanLiveLocation, { seat: otherSeat, ownerKey: "owner-a" })));
    await click("Share my location");
    expect(watch).toHaveBeenCalledTimes(2);
    await act(async () => stopLiveLocationShare(otherSeat));
  });

  it("does not restore sharing after a person starts, polls, then stops", async () => {
    await mountPlan();
    await click("Share my location");
    await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    await click("Stop sharing");
    expect(watch).toHaveBeenCalledTimes(1);
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(sharing).toBe(false);
  });

  it.each(["stop", "account", "unmount"])("does not start a stored share on %s", async (action) => {
    sharing = true;
    await mountPlan();
    expect(watch).not.toHaveBeenCalled();
    if (action === "stop") await click("Stop sharing");
    if (action === "account") {
      await act(async () => setProviderIdentity("supabase", "component-owner-b"));
      await mountPlan("owner-b");
      expect(container.textContent).toContain("Resume sharing");
    }
    if (action === "unmount") await act(async () => root.render(null));
    expect(watch).not.toHaveBeenCalled();
  });

  it("keeps a stored share paused until the person taps Resume", async () => {
    sharing = true;
    await mountPlan();
    expect(watch).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Stop sharing");
    await click("Resume sharing");
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it("clears a stored sharing view after another client stops", async () => {
    const night = { ...view(), endsAt: new Date(Date.now() + 3_600_000).toISOString() };
    fetcher.mockImplementation(async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "PUT") sharing = true;
      return Response.json({ ...night, sharing });
    });
    await mountPlan();
    await click("Share my location");
    await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    sharing = false;
    fetcher.mockImplementation(async (_input: unknown, init?: RequestInit) => init?.method === "PUT"
      ? Response.json({ code: "PLAN_LIVE_LOCATION_STOPPED" }, { status: 409 })
      : Response.json({ ...night, sharing }));
    vi.setSystemTime(Date.now() + 60_000);
    await act(async () => fix({ coords: { latitude: 51.6, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(container.textContent).toContain("Share my location");
    expect(container.textContent).not.toContain("Resume sharing");
    expect(container.textContent).not.toContain("Stop sharing");
  });

  it("keeps the active Plan live when another panel refuses sharing", async () => {
    const otherSeat = { ...SEAT, planId: "22222222-2222-4222-8222-222222222222" };
    fetcher.mockImplementation(async (input: unknown, init?: RequestInit) => {
      if (String(input).includes(otherSeat.planId)) return Response.json({ ...view(), sharing: false });
      if (init?.method === "PUT") sharing = true;
      if (init?.method === "DELETE") sharing = false;
      return Response.json(view());
    });
    await act(async () => root.render(createElement("div", null,
      createElement(PlanLiveLocation, { seat: SEAT, ownerKey: "owner-a" }),
      createElement(PlanLiveLocation, { seat: otherSeat, ownerKey: "owner-a" }),
    )));
    await click("Share my location");
    await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    await click("Share my location");
    const panels = container.querySelectorAll("section");
    expect(panels[0]!.textContent).toContain("Everyone on this plan can see where you are");
    expect(panels[0]!.textContent).not.toContain("Resume sharing");
    expect(panels[1]!.textContent).toContain("already sharing on another plan");
    expect(watch).toHaveBeenCalledTimes(1);
    expect(clearWatch).not.toHaveBeenCalled();
  });

  it("offers Stop after permission withdrawal fails to delete the first spot", async () => {
    let failDelete = true;
    fetcher.mockImplementation(async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "PUT") sharing = true;
      if (init?.method === "DELETE") {
        if (failDelete) return Response.json({}, { status: 503 });
        sharing = false;
      }
      return Response.json(view());
    });
    await mountPlan();
    await click("Share my location");
    await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    await act(async () => fail?.({ code: 1 } as GeolocationPositionError));
    expect(sharing).toBe(true);
    expect(container.textContent).toContain("Your last spot may still show");
    expect(container.textContent).not.toContain("nobody can see you");
    expect(Array.from(container.querySelectorAll("button")).some((button) => button.textContent === "Stop sharing")).toBe(true);
    failDelete = false;
    await click("Stop sharing");
    expect(sharing).toBe(false);
    expect(clearWatch).toHaveBeenCalledWith(7);
  });

  it.each(["asking", "on", "no-signal", "failed"])("keeps Stop available after remounting a %s share during a read failure", async (status) => {
    await mountPlan();
    await click("Share my location");
    if (status !== "asking") {
      await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    }
    if (status === "no-signal") await act(async () => fail?.({ code: 2 } as GeolocationPositionError));
    if (status === "failed") {
      fetcher.mockResolvedValue(Response.json({}, { status: 503 }));
      await click("Stop sharing");
    }
    await act(async () => root.render(null));
    fetcher.mockImplementation(async (_input: unknown, init?: RequestInit) => {
      if (init?.method !== "DELETE") return Response.json({}, { status: 503 });
      sharing = false;
      return Response.json(view());
    });
    await mountPlan();
    expect(container.textContent).toContain("Couldn't load who's sharing");
    await click("Stop sharing");
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(sharing).toBe(false);
    expect(container.textContent).not.toContain("Stop sharing");
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it("removes the old account's map dots before the next read finishes", async () => {
    const canvas = document.createElement("div");
    container.append(canvas);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
    const map = {
      on: vi.fn(), off: vi.fn(), project: () => ({ x: 50, y: 50 }),
      getContainer: () => canvas,
    } as unknown as LiveMap;
    const person = { memberId: "mate", name: "Private friend", latitude: 51.5, longitude: -0.13, accuracyM: 10, updatedAt: new Date().toISOString() };
    fetcher.mockResolvedValue(Response.json({ ...view(), people: [person] }));
    rememberLiveLocationNight({ ...SEAT, endsAt: view().endsAt });
    await act(async () => root.render(createElement(MapLiveOverlays, { map, sunChaserOn: false, venues: [], drink: "beer" })));
    expect(canvas.textContent).toContain("Private");
    let finish!: (value: Response) => void;
    fetcher.mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
    await act(async () => setProviderIdentity("supabase", "component-owner-b"));
    expect(canvas.textContent).not.toContain("Private");
    await act(async () => finish(Response.json({}, { status: 404 })));
    expect(canvas.textContent).not.toContain("Private");
  });

  it.each(["plan", "map"])("ignores superseded %s reads and errors after a newer empty result", async (surface) => {
    const canvas = document.createElement("div");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
    const map = {
      on: vi.fn(), off: vi.fn(), project: () => ({ x: 50, y: 50 }),
      getContainer: () => canvas,
    } as unknown as LiveMap;
    const target = surface === "map" ? canvas : container;
    const person = { memberId: "mate", name: "Private friend", latitude: 51.5, longitude: -0.13, accuracyM: 10, updatedAt: new Date().toISOString() };
    const pending: { resolve: (response: Response) => void; reject: (error: Error) => void; signal?: AbortSignal | null }[] = [];
    fetcher.mockImplementation((_input: unknown, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      pending.push({ resolve, reject, signal: init?.signal });
    }));
    if (surface === "map") {
      rememberLiveLocationNight({ ...SEAT, endsAt: view().endsAt });
      await act(async () => root.render(createElement(MapLiveOverlays, { map, sunChaserOn: false, venues: [], drink: "beer" })));
    } else await mountPlan();
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(pending).toHaveLength(2);
    expect(pending[0]!.signal?.aborted).toBe(true);
    await act(async () => pending[1]!.resolve(Response.json(view())));
    await act(async () => pending[0]!.resolve(Response.json({ ...view(), sharing: true, people: [person] })));
    expect(target.textContent).not.toContain("Private");
    if (surface === "plan") expect(target.textContent).not.toContain("Resume sharing");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => pending[3]!.resolve(Response.json({ ...view(), people: [person] })));
    await act(async () => pending[2]!.reject(new Error("offline")));
    expect(target.textContent).toContain("Private");
    expect(target.textContent).not.toContain("Couldn't load who's sharing");
  });

  it("keeps map polling at 15 seconds through unrelated parent renders", async () => {
    const canvas = document.createElement("div");
    const map = {
      on: vi.fn(), off: vi.fn(),
      getContainer: () => canvas,
    } as unknown as LiveMap;
    rememberLiveLocationNight({ ...SEAT, endsAt: view().endsAt });
    const render = () => root.render(createElement(MapLiveOverlays, { map, sunChaserOn: false, venues: [], drink: "beer" }));
    await act(async () => { render(); await vi.advanceTimersByTimeAsync(0); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => render());
    await act(async () => render());
    await act(async () => vi.advanceTimersByTimeAsync(14_999));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  const OTHER = "22222222-2222-4222-8222-222222222222";
  function mapOn(canvas: HTMLElement) {
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
    return { on: vi.fn(), off: vi.fn(), project: () => ({ x: 50, y: 50 }), getContainer: () => canvas } as unknown as LiveMap;
  }
  const overlays = (map: LiveMap) => createElement("div", null,
    createElement(MapWalkCameraControl, { onRecenter: null }),
    createElement(MapLiveOverlays, { map, sunChaserOn: false, venues: [], drink: "beer", onCrewFocus: vi.fn() }));
  const button = (text: string) => Array.from(document.querySelectorAll("button")).find((node) => node.textContent?.includes(text));
  const sent = (method: string) => fetcher.mock.calls.filter(([, init]) => (init?.method ?? "GET") === method).map(([input]) => String(input));
  const tonight = (id: string) => writeActivePlan({ id, startTime: new Date().toISOString(), stopIndex: 0, ownerId: null });

  /** What another tab wrote: the storage event carries it, and no call in this tab does. */
  const elsewhere = (key: string, newValue: string | null) => {
    if (newValue === null) localStorage.removeItem(key);
    else localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue, storageArea: localStorage }));
  };
  const note = (more: object = {}) => localStorage.setItem("pubmax_live_share", JSON.stringify([
    { planId: SEAT.planId, via: "plan", endsAt: new Date(Date.now() + 3_600_000).toISOString(), stopAsked: false, held: true, ...more },
  ]));
  async function mountMap() {
    const canvas = container.appendChild(document.createElement("div"));
    const map = mapOn(canvas);
    const target = createRoot(container.appendChild(document.createElement("div")));
    await act(async () => target.render(overlays(map)));
    return () => act(async () => target.unmount());
  }

  it("keeps Friends, the dialog, Share and Back on this map's plan when another tab opens another plan", async () => {
    fetcher.mockImplementation(async (input: unknown, init?: RequestInit) => Response.json({
      ...view(), sharing: init?.method === "PUT", title: String(input).includes(OTHER) ? "Plan B" : "Plan A",
    }));
    tonight(SEAT.planId);
    rememberLiveLocationNight({ ...SEAT, endsAt: view().endsAt });
    const unmount = await mountMap();
    const back = () => container.querySelector("a")?.getAttribute("href");
    expect(back()).toContain(SEAT.planId);
    const active = localStorage.getItem("pubmax_active_plan")!;
    await act(async () => {
      elsewhere("pubmax_active_plan", active.replaceAll(SEAT.planId, OTHER));
      elsewhere("pubmax_live_location_night", JSON.stringify({ planId: OTHER, via: "plan", endsAt: view().endsAt }));
    });
    expect(back()).toContain(SEAT.planId);
    await act(async () => button("Friends")!.click());
    const dialog = document.querySelector("[role=dialog]")!;
    expect(dialog.textContent).toContain("Plan A");
    expect(dialog.textContent).toMatch(/Everyone on this plan sees your exact spot while the app is open\. It switches off at \d\d:\d\d\./);
    await act(async () => button("Share my location")!.click());
    await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    expect([...sent("PUT"), ...sent("GET")].filter((url) => !url.includes(SEAT.planId))).toEqual([]);
    expect(sent("PUT")).toHaveLength(1);
    await act(async () => button("Stop sharing")!.click());
    expect(sent("DELETE")).toEqual([expect.stringContaining(SEAT.planId)]);
    await unmount();
  });

  it("does not offer Share from the map while the plan's name is unknown", async () => {
    tonight(SEAT.planId);
    const unmount = await mountMap();
    await act(async () => button("Friends")!.click());
    expect(document.querySelector("[role=dialog]")!.textContent).toContain("Couldn’t load the plan’s name");
    expect(button("Share my location")).toBeUndefined();
    await unmount();
  });

  it("sends the Stop a person asked for offline when the Plan page is what reloads", async () => {
    sharing = true;
    note({ stopAsked: true });
    let online = false;
    fetcher.mockImplementation(async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        if (!online) return Response.json({}, { status: 503 });
        sharing = false;
      }
      return Response.json(view());
    });
    await mountPlan();
    expect(sent("DELETE")).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(JSON.parse(localStorage.getItem("pubmax_live_share")!)).toMatchObject([{ stopAsked: true }]);
    expect(container.textContent).not.toContain("Resume sharing");
    online = true;
    await act(async () => window.dispatchEvent(new Event("online")));
    expect(sharing).toBe(false);
    expect(localStorage.getItem("pubmax_live_share")).toBeNull();
  });

  it.each([
    ["sign-out", 200], ["sign-out", 503], ["switch", 200], ["switch", 503],
  ] as const)("does not lose a share at %s from a page that never showed it, with the Stop answered %i", async (departure, answer) => {
    bindDeviceAccountOwner("component-owner-a", localStorage);
    note();
    const { endsAt } = JSON.parse(localStorage.getItem("pubmax_live_share")!)[0] as { endsAt: string };
    fetcher.mockImplementation(async () => Response.json({}, { status: answer }));
    await act(async () => stopLiveLocationBeforeAccountDeparture());
    expect(sent("DELETE")).toEqual([expect.stringContaining(SEAT.planId)]);
    await act(async () => {
      if (departure === "sign-out") releaseDeviceAccountOwner(localStorage);
      else bindDeviceAccountOwner("component-owner-b", localStorage);
      setProviderIdentity("supabase", departure === "sign-out" ? null : "component-owner-b");
    });
    expect(localStorage.getItem("pubmax_live_share")).toBeNull();
    expect(liveSharesLeftLive()).toEqual(answer === 200 ? [] : [{ planId: SEAT.planId, endsAt }]);
  });

  it("warns when the account changes with no departure step at all", async () => {
    bindDeviceAccountOwner("component-owner-a", localStorage);
    note();
    await act(async () => { bindDeviceAccountOwner("component-owner-b", localStorage); });
    expect(liveSharesLeftLive().map((left) => left.planId)).toEqual([SEAT.planId]);
    expect(localStorage.getItem("pubmax_live_share")).toBeNull();
  });

  it("keeps the last account's warning when the next one opens the same Plan", async () => {
    bindDeviceAccountOwner("component-owner-a", localStorage);
    note();
    await act(async () => { bindDeviceAccountOwner("component-owner-b", localStorage); });
    sharing = true;
    fetcher.mockImplementation(async () => Response.json(view()));
    await mountPlan();
    expect(container.textContent).toContain("Stop sharing");
    expect(liveSharesLeftLive().map((left) => left.planId)).toEqual([SEAT.planId]);
  });

  it("does not share when the browser refuses to keep the note", async () => {
    await mountPlan();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    await click("Share my location");
    expect(watch).not.toHaveBeenCalled();
    expect(sent("PUT")).toHaveLength(0);
    expect(container.textContent).toContain("This browser can’t save your Stop, so sharing stays off.");
  });

  it("keeps Stop on the map without signal, and sends it before any new position", async () => {
    rememberLiveLocationNight({ ...SEAT, endsAt: view().endsAt });
    const canvas = document.createElement("div");
    await act(async () => root.render(overlays(mapOn(canvas))));
    container.append(canvas);
    await act(async () => startLiveLocationShare(SEAT, { endsAt: new Date(Date.now() + 3_600_000).toISOString() }));
    await act(async () => fix({ coords: { latitude: 51.5, longitude: -0.13, accuracy: 10 } } as GeolocationPosition));
    const online = fetcher.getMockImplementation()!;
    fetcher.mockRejectedValue(new Error("offline"));
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(button("Friends")).toBeUndefined();
    await act(async () => button("Stop sharing")!.click());
    expect(clearWatch).toHaveBeenCalled();
    expect(button("Stopping")).toBeDefined();
    fetcher.mockReset().mockImplementation(online);
    await act(async () => window.dispatchEvent(new Event("online")));
    expect(sent("DELETE")).toHaveLength(1);
    expect(sent("PUT")).toHaveLength(0);
    expect(sharing).toBe(false);
    expect(button("Stop")).toBeUndefined();
  });

  it("sends a Stop that a reload interrupted", async () => {
    sharing = true;
    note({ stopAsked: true });
    await act(async () => adoptLiveShareMarks());
    expect(sent("DELETE")).toHaveLength(1);
    expect(localStorage.getItem("pubmax_live_share")).toBeNull();
  });

  it("opens the dialog on its own answer, and asks once for both the dialog and the map", async () => {
    const people = [{ memberId: "mate", name: "Bea", latitude: 51.5, longitude: -0.13, accuracyM: 10, updatedAt: new Date().toISOString() }];
    fetcher.mockImplementation(async () => Response.json({ ...view(), people }));
    rememberLiveLocationNight({ ...SEAT, endsAt: view().endsAt });
    const canvas = document.createElement("div");
    await act(async () => root.render(overlays(mapOn(canvas))));
    container.append(canvas);
    expect(canvas.textContent).toContain("Bea");
    let finish!: (value: Response) => void;
    fetcher.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    await act(async () => button("Friends")!.click());
    expect(document.querySelector("[role=dialog]")!.textContent).not.toContain("Bea");
    await act(async () => finish(Response.json({ ...view(), people: [] })));
    expect(document.body.textContent).not.toContain("Bea");
    fetcher.mockClear();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(sent("GET")).toHaveLength(2);
  });
});
