import { describe, expect, it } from "vitest";

import { loadWhatsOnTonight } from "@/components/map/useWhatsOnTonight";

describe("loadWhatsOnTonight near param", () => {
  const okResponse = {
    ok: true,
    status: 200,
    json: async () => ({ rows: [], asOf: null, servedAt: new Date(Date.now()).toISOString() }),
  } as unknown as Response;

  it("coarsens a viewer point before appending near=lat,lng", async () => {
    let url = "";
    await loadWhatsOnTonight({
      near: { lat: 51.51361234, lng: -0.1365789 },
      fetchImpl: async (input) => {
        url = String(input);
        return okResponse;
      },
    });
    expect(url).toBe("/api/whats-on?window=tonight&limit=60&near=51.514,-0.137");
  });
});

// Node test environment: install a window + in-memory Storage.
