import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { loadWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-07T21:00:00.000Z"));
});

afterEach(() => {
  clearSurfaceCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("never caches a fail-soft outage as an empty night", async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ rows: [], error: "Could not check listings." }));
  expect((await loadWhatsOnTonight({ fetchImpl })).status).toBe("error");
  expect((await loadWhatsOnTonight({ fetchImpl })).status).toBe("error");
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
