import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSkyReader } from "@/components/map/sunChaser/skyReader";
import { coarsenViewerPoint } from "@/lib/geo";
import { nearestNightAreaForViewport } from "@/lib/nightAreas";
import { SKY_READING_MAX_AGE_MS, type SkyReading } from "@/lib/sunChaser";

const NOW = Date.parse("2026-06-20T13:10:00Z");
const minutes = (n: number) => n * 60_000;

function body(condition: string, observedAtMs: number) {
  return { summary: { skyCondition: condition, skyObservedAt: new Date(observedAtMs).toISOString() } };
}

describe("Sun Chaser's weather reading", () => {
  let sky: SkyReading | null;
  const update = (patch: { sky: SkyReading | null }) => {
    sky = patch.sky;
  };
  const timers = {
    now: () => Date.now(),
    setTimer: (run: () => void, ms: number) => setTimeout(run, ms) as unknown as number,
    clearTimer: (id: number) => clearTimeout(id),
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    sky = null;
  });
  afterEach(() => vi.useRealTimers());

  it("keeps the network's newer reading when the cached one's timer comes due", () => {
    // The cache answers with a reading that ages out in 10 minutes, then the
    // network answers with one read just now.
    const cachedAt = NOW - SKY_READING_MAX_AGE_MS + minutes(10);
    const reader = createSkyReader({
      ...timers,
      update,
      load: (_url, _signal, onData) => {
        onData(body("Cloudy", cachedAt));
        onData(body("Rain", NOW));
      },
    });
    reader.read(51.5, -0.1);
    expect(sky).toEqual({ condition: "Rain", observedAtMs: NOW });
    vi.advanceTimersByTime(minutes(11));
    expect(sky).toEqual({ condition: "Rain", observedAtMs: NOW });
    vi.advanceTimersByTime(SKY_READING_MAX_AGE_MS);
    expect(sky).toBeNull();
  });

  it("drops an answer that lands after a newer read began", () => {
    const pending: Array<(b: ReturnType<typeof body>) => void> = [];
    const reader = createSkyReader({ ...timers, update, load: (_url, _signal, onData) => pending.push(onData) });
    reader.read(51.5, -0.1);
    reader.read(51.52, -0.12);
    pending[0]?.(body("Rain", NOW));
    expect(sky).toBeNull();
    pending[1]?.(body("Cloudy", NOW));
    expect(sky).toEqual({ condition: "Cloudy", observedAtMs: NOW });
  });

  it("sends the centre of the night area, never the map centre, and the route picks the same area", () => {
    const urls: string[] = [];
    const reader = createSkyReader({ ...timers, update, load: (url) => urls.push(url) });
    for (let lat = 51.3; lat < 51.7; lat += 0.0213) {
      for (let lng = -0.5; lng < 0.3; lng += 0.0317) {
        urls.length = 0;
        reader.read(lat, lng);
        const sent = new URL(urls[0]!, "https://example.test").searchParams;
        const centre = { lat: Number(sent.get("lat")), lng: Number(sent.get("lng")) };
        const area = nearestNightAreaForViewport("london", [lng, lat])!;
        expect(centre).toEqual({ lat: area.centre.lat, lng: area.centre.lng });
        const received = coarsenViewerPoint(centre);
        expect(nearestNightAreaForViewport("london", [received.lng, received.lat])?.slug).toBe(area.slug);
      }
    }
  });

  it("asks nothing and drops London's reading when the map moves to another city", () => {
    const load = vi.fn((_url: string, _signal: AbortSignal, onData: (b: ReturnType<typeof body>) => void) => onData(body("Rain", NOW)));
    const reader = createSkyReader({ ...timers, update, load });
    reader.read(51.5, -0.1);
    expect(sky).not.toBeNull();
    reader.read(53.7965, -1.5437);
    expect(sky).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("cancels its timer and any late answer when it closes", () => {
    const held: { late: ((b: ReturnType<typeof body>) => void) | null } = { late: null };
    let updates = 0;
    const reader = createSkyReader({
      ...timers,
      update: (patch) => {
        updates += 1;
        update(patch);
      },
      load: (_url, _signal, onData) => {
        onData(body("Rain", NOW));
        held.late = onData;
      },
    });
    reader.read(51.5, -0.1);
    const before = updates;
    reader.close();
    vi.advanceTimersByTime(SKY_READING_MAX_AGE_MS * 2);
    held.late?.(body("Cloudy", NOW));
    expect(updates).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  });
});
