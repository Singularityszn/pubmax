import { describe, expect, it } from "vitest";

import {
  CLUSTER_BOOT_SPEC,
  CLUSTER_PAINT_LAYER_IDS,
  materializeClusterPaint,
} from "@/lib/mapClusterSource";

// The /map document serializes CLUSTER_BOOT_SPEC into the pre-hydration early
// map's config (public/map-early-boot.js reads it back). JSON cannot carry a
// function, undefined, a symbol or a Date: any of those silently strips the
// rule it sits in from the early map's copy while the app's own map keeps it,
// which is exactly the drift this spec exists to prevent.
describe("CLUSTER_BOOT_SPEC stays JSON-serializable", () => {
  it("round-trips without losing rules", () => {
    const parsed = JSON.parse(JSON.stringify(CLUSTER_BOOT_SPEC));
    expect(parsed).toEqual(CLUSTER_BOOT_SPEC);
  });

  it("carries the same layer ids the app paints, in paint order", () => {
    const ids = (CLUSTER_BOOT_SPEC.layers as ReadonlyArray<{ id: string }>).map(
      (layer) => layer.id,
    );
    expect(ids).toEqual([...CLUSTER_PAINT_LAYER_IDS]);
  });

  it("materializes with every colour slot filled", () => {
    const layers = materializeClusterPaint(
      {
        textInk: "#111111",
        panelRaised: "#fdf9f4",
        halo: "rgba(253, 249, 244, 0.75)",
        line: "#e2e0e3",
        bandInk: ["#2c6b47", "#7a5a21", "#a8463a"],
      },
      ["Noto Sans Bold"],
    );
    expect(layers).toHaveLength(CLUSTER_PAINT_LAYER_IDS.length);
    for (const layer of layers) {
      expect(JSON.stringify(layer)).not.toContain("@");
      expect((layer as { layout?: { "text-font"?: string[] } }).layout?.["text-font"]).toEqual([
        "Noto Sans Bold",
      ]);
    }
  });
});
