import { MercatorCoordinate, type ImageSource, type Map as LiveMap, type MapSourceDataEvent } from "maplibre-gl";
import { MAP_OPENING_PREVIEW_CAMERA, sameCameraPose, type OpeningCameraPose } from "@/lib/mapOpeningPreview";
import snapshot from "@/lib/mapOpeningSnapshot.json";
import { bootPictures } from "./bootMap";
import { resolveOpeningGround, type MapOpeningSnapshotMeta } from "@/lib/mapOpeningSnapshot";

const ID = "opening-streets";
const WIDE_ID = "opening-streets-wide";
const active = new WeakMap<LiveMap, () => void>();

function corners(rect: typeof snapshot.ground): [[number, number], [number, number], [number, number], [number, number]] {
  const { center, zoom } = MAP_OPENING_PREVIEW_CAMERA;
  const origin = MercatorCoordinate.fromLngLat([center[0], center[1]]);
  const world = 512 * 2 ** zoom;
  const corner = (x: number, y: number): [number, number] =>
    new MercatorCoordinate(origin.x + x / world, origin.y + y / world).toLngLat().toArray();
  const { x, y, width, height } = rect;
  return [corner(x, y), corner(x + width, y), corner(x + width, y + height), corner(x, y + height)];
}

function pictureUp(root: HTMLElement): boolean {
  return root.dataset.mapPreview === "on" || Boolean(root.dataset.mapBoot);
}

// Carry the document's existing picture through the handoff. It contains only
// streets. Prices, gestures and hit testing all belong to the live map.
export function prepareOpeningStreets(map: LiveMap, pose: OpeningCameraPose): void {
  const root = document.documentElement;
  if (!pictureUp(root) || !root.dataset.mapGround) return;
  const boot = bootPictures(map);
  let image = boot?.picture;
  // An adopted map already drew this image at its geographic corners.
  // A pan changes the viewport, not the source coordinates.
  const sourcePose = image ? MAP_OPENING_PREVIEW_CAMERA : pose;
  if (!sameCameraPose(sourcePose, MAP_OPENING_PREVIEW_CAMERA) || Math.abs(pose.zoom - sourcePose.zoom) > 1.01) return;
  const element = document.querySelector<HTMLElement>(".mapOpeningGround");
  if (!element?.getClientRects().length) return;
  const pictures = resolveOpeningGround(snapshot as unknown as MapOpeningSnapshotMeta, sourcePose);
  if (!pictures) return;
  const ground = root.dataset.mapGround === "wide" ? pictures.wide : pictures;
  const theme = root.dataset.theme === "dark" ? "dark" : "light";
  const url = new URL(ground[theme], location.href).href;
  if (image?.src !== url) {
    image = new Image();
    image.src = url;
  }
  map.once("style.load", () => {
    if (!image.complete || !image.naturalWidth || !pictureUp(root) ||
        root.dataset.theme !== theme || !element.getClientRects().length) return;
    const container = map.getContainer();
    const clear = () => {
      active.delete(map);
      delete container.dataset.openingStreets;
      map.off("sourcedata", onData);
      map.off("render", onDraw);
      map.off("remove", clear);
      map.off("zoom", onZoom);
      map.off("style.load", clear);
    };
    function onZoom() {
      // A first cluster tap zooms one level. Keep its streets until the
      // tiles arrive, but never stretch a city picture to street detail.
      if (Math.abs(map.getZoom() - sourcePose.zoom) > 1.01) removeOpeningStreets(map);
    }
    function draw(id: string, picture: HTMLImageElement, rect: typeof snapshot.ground, below?: string) {
      map.addSource(id, { type: "image", coordinates: corners(rect) });
      (map.getSource(id) as ImageSource).updateImage({ image: picture });
      map.addLayer({ id, type: "raster", source: id, paint: { "raster-fade-duration": 0 } }, below);
    }
    function onDraw() {
      map.off("render", onDraw);
      if (map.getLayer(ID) && map.isSourceLoaded(ID)) container.dataset.openingStreets = "drawn";
    }
    function onData(event: MapSourceDataEvent) {
      if (event.sourceId === ID && event.sourceDataType === "idle") map.once("render", onDraw);
    }
    try {
      // Install before the app's own layers, so no venue or route is covered.
      map.on("sourcedata", onData);
      active.set(map, clear);
      map.on("remove", clear);
      map.on("zoom", onZoom);
      map.once("style.load", clear);
      draw(ID, image, ground.rect);
      // The wide streets a drag asked for, under the screen's own.
      const more = boot?.more;
      const drawMore = () => {
        if (active.get(map) === clear && map.getLayer(ID)) draw(WIDE_ID, more!, pictures.wide.rect, ID);
      };
      if (more?.complete && more.naturalWidth) drawMore();
      else more?.addEventListener("load", drawMore, { once: true });
    } catch {
      removeOpeningStreets(map);
    }
  });
}

export function removeOpeningStreets(map: LiveMap): void {
  const clear = active.get(map);
  if (!clear) return;
  clear();
  for (const id of [ID, WIDE_ID]) {
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  }
}
