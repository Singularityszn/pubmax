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
  const onStyleLoad: Array<() => void> = [];
  const images = new Set<string>();
  const calls: string[] = [];
  return {
    calls,
    images,
    getSprite: vi.fn(() => sprites),
    setSprite: vi.fn(() => calls.push("setSprite")),
    hasImage: (id: string) => images.has(id),
    addImage: (id: string) => images.add(id),
    removeImage: vi.fn((id: string) => {
      calls.push(`removeImage ${id}`);
      images.delete(id);
    }),
    once: vi.fn((_event: "style.load", listener: () => void) => {
      onStyleLoad.push(listener);
    }),
    loadStyle: () => onStyleLoad.splice(0).forEach((listener) => listener()),
  };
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

  it("gives the sprite back to the next style when the map had none at release", () => {
    const hold = createBasemapSpriteHold(true);
    hold.transformStyle(identity)(undefined, style(SPRITE));
    const map = fakeMap();
    // A lost WebGL context leaves no style; the restored snapshot has no sprite.
    map.getSprite.mockImplementationOnce(() => {
      throw new Error("Cannot read properties of null");
    });
    hold.release(map);
    expect(map.setSprite).not.toHaveBeenCalled();

    map.loadStyle();
    expect(map.setSprite).toHaveBeenCalledWith(SPRITE);
  });
});
