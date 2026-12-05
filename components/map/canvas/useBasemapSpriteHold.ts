import { useEffect, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";

export type BasemapSpriteHold = {
  /** Wraps the map's own transformStyle and takes the sprite off a style loaded while the hold lasts. */
  transformStyle: (inner: maplibregl.TransformStyleFunction) => maplibregl.TransformStyleFunction;
  /** Ends the hold and gives the taken sprite back to the map. */
  release: (map: Pick<maplibregl.Map, "getSprite" | "setSprite"> | null) => void;
};

/**
 * The basemap sprite only draws road shields, oneway arrows and town dots,
 * none of them a pin. On a cold phone its sheet and JSON shared the wire with
 * the first pin, so a style loaded while the first-pin hold lasts drops it, and
 * the map asks for it when the hold ends. Until then, the missing image
 * resolver gives each basemap icon a transparent pixel, and the sprite replaces
 * those pixels in place.
 */
export function createBasemapSpriteHold(held: boolean): BasemapSpriteHold {
  let taken: string | null = null;
  let released = !held;
  return {
    transformStyle: (inner) => (previous, next) => {
      const style = inner(previous, next);
      if (released || typeof style.sprite !== "string") return style;
      taken = style.sprite;
      const rest = { ...style };
      delete rest.sprite;
      return rest;
    },
    release: (map) => {
      released = true;
      const sprite = taken;
      taken = null;
      if (!sprite || !map) return;
      try {
        // A theme swap since then loaded a style with its own sprite.
        if (map.getSprite().length === 0) map.setSprite(sprite);
      } catch {
        // A style swap is mid-load, and that style brings its own sprite.
      }
    },
  };
}

export function useBasemapSpriteHold(
  mapRef: RefObject<maplibregl.Map | null>,
  held: boolean,
): BasemapSpriteHold {
  const [hold] = useState(() => createBasemapSpriteHold(held));

  useEffect(() => {
    if (!held) hold.release(mapRef.current);
  }, [held, hold, mapRef]);

  return hold;
}
