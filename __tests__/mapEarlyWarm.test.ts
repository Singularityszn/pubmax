import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { loadSlimVenuesFromPathResult } from "@/lib/venuesSlim";

describe("mapEarlyWarm", () => {
  it("ignores a legacy exact location when Permissions API is unavailable", async () => {
    const manifest = {
      revision: "deploy-42",
      shards: [
        { url: "/data/london.json", bbox: [-0.3, 51.3, -0.1, 51.6] },
        { url: "/data/granted.json", bbox: [0.1, 51.7, 0.4, 51.75] },
      ],
    };
    const fetchSpy = vi.fn(async (input: string) => ({
      ok: true,
      json: async () => (input === "/data/venues_slim.manifest.json?v=deploy-42" ? manifest : []),
    }));
    const getCurrentPosition = vi.fn();
    let firstPinsListener: (() => void) | undefined;
    const window = {
      innerWidth: 390,
      innerHeight: 844,
      location: { href: "https://pubmaxxing.com/map" },
      localStorage: { getItem: vi.fn((key: string) => key === "pubmax:map-opening-location:v1"
        ? JSON.stringify({ lat: 51.74, lng: 0.25 }) : null) },
      addEventListener: vi.fn((type: string, listener: () => void) => {
        if (type === "pubmax:first-pins") firstPinsListener = listener;
      }),
      dispatchEvent: vi.fn((event: { type: string }) => {
        if (event.type === "pubmax:first-pins") firstPinsListener?.();
        return true;
      }),
    };
    const script = readFileSync(
      new URL("../public/map-first-paint-init.js", import.meta.url),
      "utf8",
    );
    const context = {
      window,
      document: { currentScript: { src: "https://pubmaxxing.com/map-first-paint-init.js?v=deploy-42" } },
      navigator: {
        connection: null,
        geolocation: { getCurrentPosition },
      },
      fetch: fetchSpy,
      Map,
      Math,
      Number,
      Promise,
      setTimeout,
    };
    new Function("window", "document", "navigator", "fetch", "Map", "Math", "Number", "Promise", "setTimeout", "URL", script)(
      window,
      context.document,
      context.navigator,
      fetchSpy,
      Map,
      Math,
      Number,
      Promise,
      setTimeout,
      URL,
    );
    window.dispatchEvent({ type: "pubmax:first-pins" });

    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(fetchSpy.mock.calls.map(([input]) => input)).toContain("/data/london.json?v=deploy-42");
    expect(fetchSpy.mock.calls.map(([input]) => input)).not.toContain("/data/granted.json?v=deploy-42");
  });

  it("rejects a shard payload from another deployment revision", async () => {
    vi.stubGlobal("window", { __pubmaxMapWarm: { json: new Map() } });
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => [
        {
          id: "stale-venue",
          name: "Stale Arms",
          lat: 51.5,
          lng: -0.1,
          cheapestPrice: null,
          borough: "Camden",
        },
      ],
    })));

    await expect(
      loadSlimVenuesFromPathResult("/data/venues_slim.cell.stale.json", {
        expectedRevision: "deploy-42",
      }),
    ).resolves.toEqual({ rows: [], status: "unavailable" });

    vi.unstubAllGlobals();
  });
});
