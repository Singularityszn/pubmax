import type { StyleSpecification } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";

import { createBasemapSpriteHold } from "@/components/map/canvas/useBasemapSpriteHold";

const SPRITE = "https://tiles.openfreemap.org/sprites/ofm_f384/ofm";
const style = (sprite?: string): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [],
  ...(sprite ? { sprite } : {}),
});
const identity = (_previous: StyleSpecification | undefined, next: StyleSpecification) => next;

function fakeMap(sprites: Array<{ id: string; url: string }> = []) {
  return { getSprite: vi.fn(() => sprites), setSprite: vi.fn() };
}

describe("createBasemapSpriteHold", () => {
  it("takes the sprite off a style loaded during the hold and gives it back on release", () => {
    const hold = createBasemapSpriteHold(true);
    const loaded = hold.transformStyle(identity)(undefined, style(SPRITE));
    expect(loaded.sprite).toBeUndefined();

    const map = fakeMap();
    hold.release(map);
    expect(map.setSprite).toHaveBeenCalledWith(SPRITE);
  });

  it("keeps the inner transform's work", () => {
    const hold = createBasemapSpriteHold(true);
    const loaded = hold.transformStyle((_p, next) => ({ ...next, name: "guarded" }))(undefined, style(SPRITE));
    expect(loaded.name).toBe("guarded");
    expect(loaded.sprite).toBeUndefined();
  });

  it("leaves the sprite on a map that opens with no hold", () => {
    const hold = createBasemapSpriteHold(false);
    expect(hold.transformStyle(identity)(undefined, style(SPRITE)).sprite).toBe(SPRITE);
  });

  it("leaves the sprite on a map rebuilt after the hold ended", () => {
    const hold = createBasemapSpriteHold(true);
    hold.release(fakeMap());
    expect(hold.transformStyle(identity)(undefined, style(SPRITE)).sprite).toBe(SPRITE);
  });

  it("does not replace the sprite of a style swapped in during the hold", () => {
    const hold = createBasemapSpriteHold(true);
    hold.transformStyle(identity)(undefined, style(SPRITE));
    const map = fakeMap([{ id: "default", url: "https://example.test/other" }]);
    hold.release(map);
    expect(map.setSprite).not.toHaveBeenCalled();
  });

  it("survives a release while a style swap is still loading", () => {
    const hold = createBasemapSpriteHold(true);
    hold.transformStyle(identity)(undefined, style(SPRITE));
    const map = fakeMap();
    map.setSprite.mockImplementation(() => {
      throw new Error("Style is not done loading.");
    });
    expect(() => hold.release(map)).not.toThrow();
  });

  it("asks for the sprite once, however often the hold is released", () => {
    const hold = createBasemapSpriteHold(true);
    hold.transformStyle(identity)(undefined, style(SPRITE));
    const map = fakeMap();
    hold.release(map);
    hold.release(map);
    expect(map.setSprite).toHaveBeenCalledTimes(1);
  });
});
