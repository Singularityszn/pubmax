import { describe, expect, it, vi } from "vitest";
import type { Route } from "next";

import {
  scheduleMapCanvasWarmup,
  type MapRoutePrefetcher,
} from "@/lib/mapWarmup";
import { defined } from "@/__tests__/helpers/defined";

describe("scheduleMapCanvasWarmup", () => {
  it("does not schedule the large canvas module for Save Data or 2g", () => {
    for (const connection of [
      { saveData: true, effectiveType: "4g" },
      { saveData: false, effectiveType: "2g" },
      { saveData: false, effectiveType: "slow-2g" },
    ]) {
      const schedule = vi.fn();
      const load = vi.fn(() => Promise.resolve({}));
      scheduleMapCanvasWarmup({
        navigator: { connection },
        schedule,
        load,
        state: { status: "idle" },
      });
      expect(schedule).not.toHaveBeenCalled();
      expect(load).not.toHaveBeenCalled();
    }
  });
});

describe("warmNavRoute", () => {
  it.each(["default", "caller"] as const)("warms stale routes again with %s history", async (kind) => {
    const { warmNavRoute, warmMapRoute } = await import("@/lib/mapWarmup");
    const routes: Array<[typeof warmNavRoute, string]> = [
      [warmNavRoute, `/plan?warm=${kind}`],
      [warmMapRoute, `/map/oxford?warm=${kind}`],
    ];
    for (const [warm, href] of routes) {
      const seen = kind === "caller" ? new Set<string>() : undefined;
      const prefetch = vi.fn<MapRoutePrefetcher["prefetch"]>();
      const siblingHref = `${href}&sibling=1` as Route;
      warm({ prefetch }, `${href}#main` as Route, seen);
      warm({ prefetch }, siblingHref, seen);
      warm({ prefetch }, href as Route, seen);
      expect(prefetch).toHaveBeenCalledTimes(2);

      defined(defined(prefetch.mock.calls[0])[1]?.onInvalidate)();
      warm({ prefetch }, siblingHref, seen);
      expect(prefetch).toHaveBeenCalledTimes(2);
      warm({ prefetch }, `${href}#details` as Route, seen);
      expect(prefetch).toHaveBeenCalledTimes(3);
      expect(defined(prefetch.mock.calls[2])[0]).toBe(href);

      defined(defined(prefetch.mock.calls[2])[1]?.onInvalidate)();
      warm({ prefetch }, href as Route, seen);
      expect(prefetch).toHaveBeenCalledTimes(4);
    }
  });
});
