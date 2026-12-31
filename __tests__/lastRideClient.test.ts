import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetLastRideClientCache,
  loadLastRide,
  loadStableLastRide,
  prefetchLastRide,
} from "@/lib/lastRideClient";
import { defined } from "@/__tests__/helpers/defined";

beforeEach(() => {
  __resetLastRideClientCache();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("last-ride client cache", () => {
  it.each(["2026-12-31T04:00:00Z", "2026-07-01T03:00:00Z"])(
    "does not reuse a timetable or pending live read across 04:00 London (%s)",
    async (boundary) => {
      vi.useFakeTimers();
      const start = Date.parse(boundary);
      vi.setSystemTime(start - 30_000);
      const venue = ["london", 51.5, -0.12] as const;
      const fetchSpy = vi.spyOn(global, "fetch")
        .mockResolvedValueOnce(Response.json({ generatedAt: new Date().toISOString(), trains: [{ clock: "00:10" }] }))
        .mockResolvedValueOnce(Response.json({ generatedAt: new Date().toISOString(), trains: [{ clock: "00:10" }] }))
        .mockResolvedValueOnce(Response.json({ generatedAt: new Date(start).toISOString(), trains: [] }))
        .mockRejectedValueOnce(new Error("offline"));
      prefetchLastRide(...venue);
      vi.setSystemTime(start - 1);
      expect((await loadStableLastRide(...venue))?.trains).toHaveLength(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const pending = loadLastRide(...venue);
      vi.setSystemTime(start);
      const stable = loadStableLastRide(...venue);
      const live = loadLastRide(...venue);
      await Promise.all([
        expect(pending).rejects.toThrow("Service day changed"),
        expect(live).rejects.toThrow("offline"),
      ]);
      await expect(stable).resolves.toMatchObject({ trains: [] });
    },
  );

  it("rejects malformed leave-by lists before a card can render them", async () => {
    const generatedAt = new Date().toISOString();
    const train = { lineName: "Central", clock: "00:30", leaveByIso: generatedAt };
    const request = vi.spyOn(global, "fetch");
    for (const leaveBys of ["broken", [null], [train, { ...train, leaveByIso: "invalid" }]]) {
      request.mockResolvedValueOnce(Response.json({ generatedAt, decision: { leaveBys } }));
      await expect(loadLastRide("london", 51.5, -0.12)).rejects.toThrow();
    }
    const valid = { generatedAt, decision: { leaveBys: [train] } };
    request.mockResolvedValueOnce(Response.json(valid));
    await expect(loadLastRide("london", 51.5, -0.12)).resolves.toEqual(valid);
  });

  it("cannot promote prefetched timetable departures to live", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          generatedAt: new Date().toISOString(),
          station: { name: "Westminster" },
          trains: [],
          departures: [
            {
              lineId: "district",
              lineName: "District",
              colour: "#00782a",
              times: ["23:41"],
              live: true,
            },
          ],
          decision: { decision: "order_one_more" },
        }),
        { status: 200 },
      ),
    );

    const result = await loadStableLastRide("london", 51.5, -0.12);

    expect(defined(result?.departures?.[0]).live).toBe(false);
    expect(result?.decision).toBeUndefined();
  });

  it("drops a failed request so a later card read can retry", async () => {
    const fetchSpy = vi
      .spyOn(global, "fetch")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ generatedAt: new Date().toISOString(), station: { name: "Temple" }, trains: [] }), {
          status: 200,
        }),
      );

    await expect(loadLastRide("london", 51.51, -0.11)).rejects.toThrow("offline");
    await expect(loadLastRide("london", 51.51, -0.11)).resolves.toEqual(
      expect.objectContaining({ station: { name: "Temple" } }),
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
