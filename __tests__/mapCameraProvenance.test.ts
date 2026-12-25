import { describe, expect, it } from "vitest";
import { createMapCameraOwnership } from "@/lib/mapCameraProvenance";

const home = { center: [-0.0916478, 51.5286] as [number, number], zoom: 15, pitch: 38, bearing: 0 };
const elsewhere = { ...home, center: [-0.134, 51.511] as [number, number] };

describe("camera persistence ownership", () => {
  it("invalidates a queued save and an outstanding restore before location resolves", () => {
    const camera = createMapCameraOwnership();
    camera.beginPublicPlace(home.center, home.zoom);
    camera.settle(home);
    const save = camera.capture(home)!;
    const restore = camera.checkpoint();
    camera.exposeLocation();
    expect(save.isCurrent()).toBe(false);
    expect(restore()).toBe(false);
    camera.settle(home);
    expect(camera.capture(home)).toBeNull();
  });
  it("keeps location exposure private even after later public-place choices", () => {
    const camera = createMapCameraOwnership();
    camera.settle(elsewhere);
    camera.exposeLocation();
    camera.beginPublicPlace(elsewhere.center, elsewhere.zoom);
    expect(camera.capture(elsewhere)).toBeNull();
    camera.settle(elsewhere);
    expect(camera.capture(elsewhere)).toBeNull();
  });
});
