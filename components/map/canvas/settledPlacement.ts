/**
 * Do not place the map's labels again when nothing that decides them changed.
 *
 * MapLibre places every symbol and rebuilds its buffers on each frame of a map
 * with no fade, which is how a new price shows on its tile's first frame. On a
 * phone that is two thirds of a frame that draws the same picture. MapLibre has
 * its own test for a placement that still stands, but only a map with a fade
 * reads it. This reads the same test first, and leaves every other case to it.
 *
 * A tile that is replaced is held for one more pass, which hides its symbols.
 * MapLibre then drops the tile without asking for a frame. So a pass with a held
 * tile always runs. So does the next one, on a frame asked for here: the tile can
 * come back with its symbols still hidden, or leave its copy of a shared symbol.
 */
import type * as maplibregl from "maplibre-gl";

type Style = NonNullable<maplibregl.Map["style"]>;
type Tile = NonNullable<ReturnType<Style["tileManagers"][string]["getTileByID"]>>;
type Place = Style["_updatePlacement"];

const guarded = new WeakSet<object>();
/** Styles whose last pass hid the symbols of a held tile. */
const hid = new WeakSet<Style>();

const holdsTile = (style: Style) => Object.values(style.tileManagers)
  .some((manager) => manager.getIds().some((id) => manager.getTileByID(id)?.holdingForSymbolFade()));

/** True when a symbol tile arrived, left or was rebuilt. The index takes the change in, as MapLibre's own pass does. */
function symbolTilesChanged(style: Style, lng: number): boolean {
  let changed = false;
  const tilesOf = new Map<string, Tile[]>();
  for (const id of style._order) {
    const layer = style._layers[id];
    if (layer?.type !== "symbol") continue;
    let tiles = tilesOf.get(layer.source);
    if (!tiles) {
      const manager = style.tileManagers[layer.source];
      if (!manager) return true;
      tiles = manager.getRenderableIds(true).flatMap((tile) => manager.getTileByID(tile) ?? [])
        .sort((a, b) => (b.tileID.overscaledZ - a.tileID.overscaledZ) || (a.tileID.isLessThan(b.tileID) ? -1 : 1));
      tilesOf.set(layer.source, tiles);
    }
    if (style.crossTileSymbolIndex.addLayer(layer, tiles, lng)) changed = true;
  }
  return changed;
}

export function keepSettledPlacement(map: maplibregl.Map): void {
  const engine = map.style && (Object.getPrototypeOf(map.style) as Style);
  if (!engine?._updatePlacement || !engine._placementInputsChanged || guarded.has(engine)) return;
  guarded.add(engine);
  const place = engine._updatePlacement;
  engine._updatePlacement = function (this: Style, ...args: Parameters<Place>): boolean {
    const [camera, world, boxes, fade, crossSource, force] = args;
    const holds = holdsTile(this);
    const owed = holds || hid.has(this);
    if (holds) {
      hid.add(this);
      this.map.triggerRepaint();
    } else hid.delete(this);
    if (force || fade !== 0 || this._layerOrderChanged || !this.pauseablePlacement?.isDone()) return place.apply(this, args);
    const changed = symbolTilesChanged(this, world.wraps ? camera.center.lng : 0);
    if (!changed && !owed && !this._placementInputsChanged(camera, boxes, crossSource)) return false;
    // This pass places every tile taken in above, so it owes no second frame for them.
    return place.apply(this, args);
  };
}
