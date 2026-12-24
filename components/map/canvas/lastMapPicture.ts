import type * as maplibregl from "maplibre-gl";

import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { saveLastMapPicture } from "@/lib/lastMapPicture";
import { cameraMatchesPreview, MAP_OPENING_PREVIEW_RETRACT_EVENT, type OpeningCameraPose } from "@/lib/mapOpeningPreview";
import { thisMapOpensOnLondon } from "@/lib/mapReturnOpening";
import { safeLocalStorage } from "@/lib/safeStorage";

/** Longer than the pause between the two writes of the pubs (sourceData.ts), where the map also goes idle. */
const SETTLE_MS = 400;
/** A reader can move the map early, so the first settled map is kept, then the fuller ones that follow. */
const MAX_PICTURES = 3;
const MAX_PIXELS = 1_600_000;
const JPEG_QUALITY = 0.6;

/** The document's own picture still covers the map. */
const OPENING = new Set<string | undefined>(["on", "markers", "last"]);

type LastMapWindow = Window & { __pubmaxLastMap?: { bearing: number } };

/** The loading frame, and the notice that saved pubs still wait for today's. */
const UNFINISHED_MAP = ".mapLoading, .mapResumeUpdating";
/** Few clusters are drawn as page elements (donutClusters.ts), so a copy of the canvas would have no price in them. */
const NOT_ON_THE_CANVAS = `${UNFINISHED_MAP}, .donut-cluster-marker`;

/**
 * Open the map under the picture of the last one: at the angle it was taken
 * at, so the handoff does not turn, and covered until the map has drawn
 * today's pubs. The saved pubs drawn first have no estimated prices, so an
 * earlier handoff dropped those pins for about a second.
 */
export function openUnderLastMapPicture(map: maplibregl.Map): void {
  const last = (window as LastMapWindow).__pubmaxLastMap;
  if (!last || document.documentElement.dataset.mapPreview !== "last") return;
  map.jumpTo({ bearing: last.bearing });
  let timer: number | undefined;
  const wait = () => window.clearTimeout(timer);
  const settle = () => {
    wait();
    timer = window.setTimeout(() => {
      if (document.querySelector(UNFINISHED_MAP)) return;
      stop();
      delete (window as LastMapWindow).__pubmaxLastMap;
      window.dispatchEvent(new Event(MAP_OPENING_PREVIEW_RETRACT_EVENT));
      // The settled map is the next picture, and a quiet map would not go idle again.
      map.triggerRepaint();
    }, SETTLE_MS);
  };
  const stop = () => {
    wait();
    map.off("idle", settle);
    map.off("render", wait);
    map.off("dataloading", wait);
  };
  map.on("idle", settle);
  map.on("render", wait);
  map.on("dataloading", wait);
  map.once("remove", stop);
}

/** The same screens public/theme-init.js opens on the document's own prices instead of the picture. */
const opensOnDocumentPrices = () =>
  window.innerWidth <= 440 && window.innerHeight <= 960 && window.matchMedia("(orientation: portrait)").matches;

async function encode(canvas: HTMLCanvasElement): Promise<string | null> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
  if (!blob) return null;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/** Keep a picture of the settled opening map for the next visit's first frame. */
export function keepLastMapPicture(map: maplibregl.Map, poseOf: () => OpeningCameraPose): void {
  if (window.location.pathname !== "/map" || opensOnDocumentPrices()) return;
  let timer: number | undefined;
  let taken = 0;
  let ownDraw = false;
  const canKeep = () =>
    thisMapOpensOnLondon() && !window.location.search && !map.isMoving() && document.visibilityState === "visible" &&
    !document.querySelector(NOT_ON_THE_CANVAS) &&
    !OPENING.has(document.documentElement.dataset.mapPreview) && cameraMatchesPreview(poseOf());
  const draw = () => {
    if (!canKeep()) return;
    ownDraw = true;
    taken += 1;
    if (taken === MAX_PICTURES) map.off("idle", settle);
    const owner = deviceAccountOwner(safeLocalStorage());
    const source = map.getCanvas();
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (source.width * source.height)));
    const copy = document.createElement("canvas");
    copy.width = Math.round(source.width * scale);
    copy.height = Math.round(source.height * scale);
    const context = copy.getContext("2d");
    if (!context) return;
    context.drawImage(source, 0, 0, copy.width, copy.height);
    const box = map.getContainer().getBoundingClientRect();
    const picture = {
      at: Date.now(), w: window.innerWidth, h: window.innerHeight,
      theme: document.documentElement.dataset.theme ?? "",
      box: [box.left, box.top, box.width, box.height] as [number, number, number, number],
      bearing: map.getBearing(),
    };
    void encode(copy).then((src) => {
      // The account can change while the picture is encoded.
      if (src && thisMapOpensOnLondon() && deviceAccountOwner(safeLocalStorage()) === owner) saveLastMapPicture({ ...picture, src });
    });
  };
  const cancel = () => window.clearTimeout(timer);
  const settle = () => {
    cancel();
    // The draw made for a picture settles too, and shows nothing new.
    if (ownDraw) {
      ownDraw = false;
      return;
    }
    timer = window.setTimeout(() => {
      if (!canKeep()) return;
      // WebGL drops a frame once it is on screen, so the copy is taken inside a draw.
      map.once("render", draw);
      map.triggerRepaint();
    }, SETTLE_MS);
  };
  map.on("idle", settle);
  map.on("movestart", cancel);
  map.once("remove", cancel);
}
