import { useEffect, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";

/** The map calls a hold makes. */
type SpriteHoldMap = {
  getSprite(): readonly unknown[];
  setSprite(sprite: string): unknown;
  once(type: "style.load", listener: () => void): unknown;
  hasImage(id: string): boolean;
  removeImage(id: string): unknown;
};

type StandInMap = {
  addImage(id: string, image: { width: number; height: number; data: Uint8Array }): unknown;
};

export type BasemapSpriteHold = {
  /** Wraps the map's own transformStyle and takes the sprite off a style loaded while the hold lasts. */
  transformStyle: (inner: maplibregl.TransformStyleFunction) => maplibregl.TransformStyleFunction;
  /**
   * Answers a basemap image the style misses with a transparent pixel, so
   * MapLibre does not warn. A stand-in added while the sprite is taken is
   * removed before the sprite comes back: the sprite would otherwise be
   * written over that 1x1 atlas slot at full size.
   */
  standIn: (map: StandInMap, id: string) => void;
  /** Ends the hold and gives the taken sprite back to the map. */
  release: (map: SpriteHoldMap | null) => void;
};

/**
 * The basemap sprite only draws road shields, oneway arrows and town dots,
 * none of them a pin. On a cold phone its sheet and JSON shared the wire with
 * the first pin, so a style loaded while the first-pin hold lasts drops it, and
 * the map asks for it when the hold ends. Until then the basemap icons are
 * simply absent, and the tiles that use them reload when the sprite lands. A
 * theme swap or fallback style during the hold passes through the same
 * transformStyle, so its sprite is the one given back.
 */
export function createBasemapSpriteHold(held: boolean): BasemapSpriteHold {
  let taken: string | null = null;
  let released = !held;
  const heldStandIns = new Set<string>();
  const release: BasemapSpriteHold["release"] = (map) => {
    released = true;
    const sprite = taken;
    if (!sprite || !map) return;
    try {
      for (const id of heldStandIns) if (map.hasImage(id)) map.removeImage(id);
      heldStandIns.clear();
      // A theme swap since then loaded a style with its own sprite.
      if (map.getSprite().length === 0) map.setSprite(sprite);
      taken = null;
    } catch {
      // No style to give it to: a swap is mid-load, or a lost WebGL context
      // will restore a snapshot taken without the sprite. Give it to whichever
      // style loads next.
      map.once("style.load", () => release(map));
    }
  };
  return {
    transformStyle: (inner) => (previous, next) => {
      const style = inner(previous, next);
      if (released || typeof style.sprite !== "string") return style;
      taken = style.sprite;
      const rest = { ...style };
      delete rest.sprite;
      return rest;
    },
    standIn: (map, id) => {
      map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
      if (taken !== null) heldStandIns.add(id);
    },
    release,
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
