import { describe, expect, it } from "vitest";

import { loadWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import type { WhatsOnRow } from "@/lib/whatsOn";

function jsonResponse(body: Record<string, unknown>, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => ({ servedAt: new Date(Date.now()).toISOString(), ...body }),
  } as unknown as Response;
}

const validRow: WhatsOnRow = {
  id: "r1",
  venueId: "v1",
  placeName: "The Test Arms",
  kind: "quiz",
  startsAt: "2026-07-12T19:00:00.000Z",
  title: "Quiz night",
  source: { label: "Org", url: "https://example.com" },
  observedAt: "2026-07-12T09:00:00.000Z",
  confidence: "listed",
};

describe("loadWhatsOnTonight (W1 primary-spine loader)", () => {
  it("returns ready with validated rows on a good response", async () => {
    const result = await loadWhatsOnTonight({
      fetchImpl: async () =>
        jsonResponse({ rows: [validRow, { junk: true }], asOf: "2026-07-12T10:00:00.000Z" }),
    });
    expect(result.status).toBe("ready");
    expect(result.rows).toHaveLength(1);
    expect(result.asOf).toBe("2026-07-12T10:00:00.000Z");
  });

  it("reports unknown freshness with a null source time (never request time)", async () => {
    const result = await loadWhatsOnTonight({
      fetchImpl: async () =>
        jsonResponse({
          rows: [validRow],
          servedAt: new Date(Date.now()).toISOString(),
          sourceObservedAt: null,
          sourceFreshnessKind: "unknown",
          asOf: null,
        }),
    });
    expect(result.sourceFreshnessKind).toBe("unknown");
    expect(result.sourceObservedAt).toBeNull();
    expect(result.asOf).toBeNull();
  });

  it("returns error for the route's fail-soft HTTP 200 envelope", async () => {
    const result = await loadWhatsOnTonight({
      fetchImpl: async () =>
        jsonResponse({
          rows: [],
          asOf: "2026-07-12T10:00:00.000Z",
          error: "Store unavailable",
        }),
    });
    expect(result.status).toBe("error");
    expect(result.rows).toEqual([]);
    expect(result.asOf).toBe("2026-07-12T10:00:00.000Z");
  });
});
