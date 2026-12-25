import { describe, expect, it } from "vitest";

import {
  createPinRevealCoordinator,
  revealTimeoutNotice,
  type BasemapNoticeOwner,
} from "@/components/map/canvas/pinRevealCoordinator";

function harness({
  confirmVisibleFrameBeforeReveal = false,
  compositeConfirmFrames = 0,
  requiresBasemapPaint = true,
  preferLocalPins = false,
  pinsCovered = false,
}: {
  confirmVisibleFrameBeforeReveal?: boolean;
  compositeConfirmFrames?: number;
  requiresBasemapPaint?: boolean;
  preferLocalPins?: boolean;
  pinsCovered?: boolean;
} = {}) {
  let basemapPainted = false;
  let pinsPaintable = true;
  let localPinsPreferred = preferLocalPins;
  let nextId = 1;
  const timers = new Map<number, () => void>();
  const timerDelays = new Map<number, number>();
  const frames = new Map<number, () => void>();
  const renderListeners = new Set<() => void>();
  const idleListeners = new Set<() => void>();
  const visibility: boolean[] = [];
  const reveals: Array<{ reason: string; generation: number }> = [];
  const timeoutRecoveries: number[] = [];
  const basemapStalls: number[] = [];
  let noticeOwner: BasemapNoticeOwner = "none";

  const coordinator = createPinRevealCoordinator({
    pinRevealTimeoutMs: 3_000,
    readyCeilingMs: 12_000,
    hasBasemapPainted: () => basemapPainted,
    hasPinsPaintable: () => pinsPaintable,
    requiresBasemapPaint,
    preferLocalPins: () => localPinsPreferred,
    pinsCovered: () => pinsCovered,
    confirmVisibleFrameBeforeReveal,
    compositeConfirmFrames,
    scheduleFrame: (callback) => {
      const id = nextId++;
      frames.set(id, callback);
      return id;
    },
    cancelFrame: (id) => {
      frames.delete(id);
    },
    setPinsVisible: (visible) => visibility.push(visible),
    subscribeRender: (listener) => {
      renderListeners.add(listener);
      return () => renderListeners.delete(listener);
    },
    subscribeIdle: (listener) => {
      idleListeners.add(listener);
      return () => idleListeners.delete(listener);
    },
    setTimer: (callback, delayMs) => {
      const id = nextId++;
      timers.set(id, callback);
      timerDelays.set(id, delayMs);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
      timerDelays.delete(id);
    },
    canRecoverAfterTimeout: () => noticeOwner === "timeout",
    onPaintAfterTimeout: (generation: number) => {
      noticeOwner = "none";
      timeoutRecoveries.push(generation);
    },
    onBasemapStalled: (generation: number) => {
      noticeOwner = "timeout";
      basemapStalls.push(generation);
    },
    onReveal: (reason, generation) => {
      const notice = revealTimeoutNotice(reason, noticeOwner, {
        basemapPainted,
        venueData: pinsPaintable ? "ready" : "pending",
        filteredVenueCount: 1,
        pinsPaintable,
      });
      if (notice?.kind === "tiles") noticeOwner = "timeout";
      reveals.push({ reason, generation });
    },
  });

  return {
    coordinator,
    setPreferLocalPins(value: boolean) { localPinsPreferred = value; },
    visibility,
    reveals,
    timeoutRecoveries,
    basemapStalls,
    renderListeners,
    idleListeners,
    timers,
    getNoticeOwner() {
      return noticeOwner;
    },
    reportGenuineFailure() {
      noticeOwner = "errors";
    },
    setBasemapPainted(value: boolean) { basemapPainted = value; },
    setPinsPaintable(value: boolean) { pinsPaintable = value; },
    fireRender() { [...renderListeners].forEach((listener) => listener()); },
    fireIdle() { [...idleListeners].forEach((listener) => listener()); },
    fireByDelay(delayMs: number) {
      for (const [id, delay] of timerDelays) {
        if (delay === delayMs) {
          const callback = timers.get(id);
          callback?.();
          return;
        }
      }
    },
    firePinTimeout() { this.fireByDelay(3_000); },
    fireCeiling() { this.fireByDelay(12_000); },
    fireFrame() {
      const next = frames.entries().next();
      if (next.done) return;
      const [id, callback] = next.value;
      frames.delete(id);
      callback();
    },
  };
}

describe("pin reveal coordinator", () => {
  it("keeps pins gated until basemap tiles have painted", () => {
    const h = harness();
    h.coordinator.arm();

    h.fireRender();
    h.fireIdle();
    expect(h.visibility).toEqual([false]);

    h.setBasemapPainted(true);
    h.fireRender();

    expect(h.visibility).toEqual([false, true]);
    expect(h.reveals).toEqual([{ reason: "tiles", generation: 1 }]);
    expect(h.renderListeners.size).toBe(0);
    expect(h.idleListeners.size).toBe(0);
    expect(h.timers.size).toBe(0);
  });

  it("reveals a fixed walk only after its local pins and composite paint, without waiting for tiles", () => {
    const h = harness({ preferLocalPins: true });
    h.setPinsPaintable(false);
    h.coordinator.arm();
    h.fireRender();
    expect(h.visibility).toEqual([false]);
    expect(h.reveals).toEqual([]);

    h.setPinsPaintable(true);
    h.fireRender();
    expect(h.visibility).toEqual([false, true]);
    expect(h.reveals).toEqual([]);
    h.fireRender();
    h.fireFrame();
    expect(h.reveals).toEqual([]);
    h.fireFrame();
    expect(h.reveals).toEqual([{ reason: "pins", generation: 1 }]);
  });

  it("lifts the chrome at the honest ceiling only when tiles never settle", () => {
    const h = harness();
    h.coordinator.arm();
    h.firePinTimeout();
    h.fireCeiling();
    h.fireCeiling();

    expect(h.visibility).toEqual([false, true]);
    expect(h.reveals).toEqual([{ reason: "timeout", generation: 1 }]);
  });
});
