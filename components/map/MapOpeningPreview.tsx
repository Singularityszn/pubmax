"use client";

import type { CSSProperties } from "react";
import { useEffect, useRef } from "react";

import { donutFigureFontSize, DONUT_OUTER_RADIUS_LARGE } from "@/lib/donutClusterGeometry";
import {
  frameCameraMatchesPreview,
  frameMatchesPreview,
  MAP_OPENING_FRAME_EVENT,
  MAP_OPENING_PREVIEW_CAMERA,
  MAP_OPENING_PREVIEW_DONE_MARK,
  MAP_OPENING_PREVIEW_RETRACT_EVENT,
  MAP_OPENING_PREVIEW_TURN_EVENT,
  readPublishedOpeningFrame,
  type MapOpeningFrame,
  type OpeningCameraPose,
} from "@/lib/mapOpeningPreview";
import type { OpeningPreviewDisc } from "@/lib/mapOpeningPreviewDiscs";
import { largestCoveredTurn, type OpeningGround } from "@/lib/mapOpeningSnapshot";
import { PHONE_OPENING_OFFSET_Y } from "@/lib/phoneOpeningFrame";
import { BASEMAP_DRAWN_EVENT, PINS_VISIBLE_EVENT } from "@/lib/performanceMarks";

import "./mapOpeningPreview.css";

// THE OPENING PRICES, DRAWN BY THE DOCUMENT (lib/mapOpeningPreview.ts owns the
// why). The discs ship in the prerendered /map HTML and show from the first
// paint only when public/theme-init.js enables the preview. Its eligibility
// rules live in docs/rules/components-map-canvas-and-pins.md. Hydration adds the
// handoff: the preview stands down when the map reveals its own pins, or the
// moment the frame the map is about to draw differs from the one drawn here
// (the canvas publishes each one before its reveal, and this re-clusters it:
// another camera, another cluster, another count, another cheapest price or
// another band mix), or when the map says it cannot draw at all. It never
// re-appears.
//
// THE GROUND UNDER THEM (lib/mapOpeningSnapshot.ts) is a picture of the
// opening basemap, laid on the same camera. It sits UNDER the
// map stage, so the stage's chrome and loading line stay on top of it, and
// while it shows, the stage's loading paper is see-through and the canvas is
// held transparent (mapOpeningPreview.css). That is why the handoff after a reveal
// waits for the loading frame to lift: the canvas is covered until then, and
// standing down at the reveal itself put the loading frame back on screen for
// the 1.2 to 1.9 s the reveal took to unmount it (measured, 390x844, 4x CPU).
// It also waits for the streets in view to be drawn, or the pins stood on bare
// paper while the street tiles were still arriving.
//
// The disc is the canvas's: neutral paper, a plain ring, "from" over the
// cheapest figure in that figure's own band ink (components/map/canvas/
// filters.ts, clusterLabelExpr). The "n pubs" caption under a canvas disc is
// left off: the map drops a caption where a neighbour is in its way, and the
// document cannot know which, so it draws none rather than one the map won't.

/** The ink a figure wears, by the band of the pub that says it. */
const FIGURE_INKS = [
  "var(--price-band-cheap-ink)",
  "var(--price-band-average-ink)",
  "var(--price-band-expensive-ink)",
] as const;

/**
 * The app's map is not on screen yet: its code is still downloading (the
 * skeleton FairPintMapLoader holds) or its loading frame (MapLoadingFrame)
 * covers the canvas. The document's own map can reveal its pins long before
 * either goes.
 */
const MAP_NOT_SHOWN_SELECTOR = ".mapSkeleton, .mapLoading";
/** The app's map code failed to arrive (FairPintMapLoader's card). */
const MAP_CODE_FAILED_SELECTOR = '.fairPintCard[role="alert"]';
/** The longest the preview waits, after the reveal, for the streets to be drawn. */
const MAP_SHOWS_CEILING_MS = 3000;
/**
 * The longest it waits, once the app's map has mounted, for anything. The
 * loading frame is the shell's to lift and the shell bounds that itself
 * (MAP_CANVAS_READINESS_CEILING_MS), so this only stops a preview outliving a
 * frame that somehow never goes. Code that is still downloading has not
 * failed: its failure card is the last word there.
 */
const MAP_SHOWS_BACKSTOP_MS = 10_000;

function standDown(): void {
  const root = document.documentElement;
  // A map the document built (public/map-engine-boot.js) ends its own hold here.
  delete root.dataset.mapBoot;
  if (!["on", "markers", "last"].includes(root.dataset.mapPreview ?? "")) return;
  if (root.dataset.mapPreview === "last") document.querySelector(".mapLastPicture")?.replaceChildren();
  root.dataset.mapPreview = "done";
  try {
    performance.mark(MAP_OPENING_PREVIEW_DONE_MARK);
  } catch {
    // A timing mark is diagnostic only.
  }
}

/**
 * After the reveal, stand down in the frame the map is there to be seen: the
 * app's map has mounted, its loading frame has lifted and the canvas has painted either the phone's
 * street image or live tiles. Standing down on the lift alone showed the engine's
 * pins on bare paper while its street tiles were still arriving, a blank
 * frame between the picture and the map.
 *
 * The streets have a ceiling, for a map whose tiles fail: after
 * MAP_SHOWS_CEILING_MS the lift alone will do. The lift has none of its own,
 * because standing down while the loading frame is still up shows that frame
 * on bare paper, which is never better than the picture: a busy phone took
 * 3.1 to 3.6 s to lift it after the reveal and showed exactly that.
 * The document's map reveals its pins first, and standing down while the app's
 * map code still downloaded left the reader on the bare skeleton until it
 * came. MAP_SHOWS_BACKSTOP_MS and the code's failure card are the last word.
 *
 * The streets wait is only for a picture that still shows the prices. When
 * the discs have gone (data-map-preview-discs), the picture held the streets
 * without a price for 2.5 to 3.5 s while the map's own pins waited under it
 * (every cold run, 390x844), so it stands down when the frame lifts.
 * Returns the cleanup.
 */
function standDownWhenTheMapShows(): () => void {
  const frameLifted = () => !document.querySelector(MAP_NOT_SHOWN_SELECTOR);
  const codeFailed = () => document.querySelector(MAP_CODE_FAILED_SELECTOR) !== null;
  const mapMounted = () => !document.querySelector(".mapSkeleton");
  // With no street picture, waiting for tiles puts the document buttons
  // on top of the live prices. Retire them as soon as the loading frame lifts.
  const buttonsOnly = Boolean(document.querySelector(".mapEarly")?.getClientRects().length) &&
    !document.querySelector(".mapOpeningGround")?.getClientRects().length;
  const streetsDrawn = () =>
    buttonsOnly || document.documentElement.dataset.mapPreviewDiscs === "off" ||
    document.querySelector('[data-opening-streets="drawn"]') !== null ||
    performance.getEntriesByName(BASEMAP_DRAWN_EVENT).length > 0;
  if (codeFailed() || (frameLifted() && streetsDrawn())) {
    standDown();
    return () => {};
  }
  let streetsWaived = false;
  let ceiling = 0;
  let backstop = 0;
  // A mutation callback runs before the next paint, and the streets mark is
  // set inside the engine's own render, so either way the frame that shows
  // the map is the frame that drops the preview.
  const check = () => {
    if (codeFailed() || (frameLifted() && (streetsDrawn() || streetsWaived))) return finish();
    if (!backstop && mapMounted()) backstop = window.setTimeout(finish, MAP_SHOWS_BACKSTOP_MS);
  };
  const observer = new MutationObserver(check);
  const stop = () => {
    observer.disconnect();
    window.removeEventListener(BASEMAP_DRAWN_EVENT, check);
    window.clearTimeout(ceiling);
    window.clearTimeout(backstop);
  };
  const finish = () => {
    stop();
    standDown();
  };
  observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ["data-opening-streets"] });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-map-preview-discs"] });
  window.addEventListener(BASEMAP_DRAWN_EVENT, check);
  ceiling = window.setTimeout(() => {
    streetsWaived = true;
    check();
  }, MAP_SHOWS_CEILING_MS);
  check();
  return stop;
}

/** The canvas ends the last map's picture itself (components/map/canvas/lastMapPicture.ts). This bounds a map that never settles. */
function standDownAtTheCeiling(): () => void {
  const ceiling = window.setTimeout(standDown, MAP_SHOWS_CEILING_MS);
  return () => window.clearTimeout(ceiling);
}

/**
 * How many previews are mounted. The document's preview belongs to the cold
 * first load only, so leaving /map before the handoff stands it down: on a
 * return through the app's own navigation the root still says "on", and the
 * marks the first map left (`pubmax:pins-visible`, and the streets mark the
 * canvas clears for each new map) would hand over a frame no map has drawn.
 * Counted rather than flagged so React's development double mount, which
 * unmounts and mounts again in the same turn, is not a departure.
 */
let mountedPreviews = 0;

export default function MapOpeningPreview({
  discs,
  ground = null,
  groundSoft,
  camera = MAP_OPENING_PREVIEW_CAMERA,
}: {
  discs: readonly OpeningPreviewDisc[];
  ground?: OpeningGround | null;
  /** The camera the discs are laid out for: the city's opening camera. */
  camera?: OpeningCameraPose;
  /** The soft copy of a ground picture, by that picture's address (lib/mapOpeningGroundSoft.json). */
  groundSoft?: Readonly<Record<string, string>>;
}) {
  const groundRef = useRef<HTMLDivElement>(null);
  const discsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mountedPreviews += 1;
    return () => {
      mountedPreviews -= 1;
      window.setTimeout(() => {
        if (mountedPreviews > 0) return;
        standDown();
        // The next map opens inside the app, on any link (public/theme-init.js).
        document.documentElement.dataset.mapSearch = "off";
      }, 0);
    };
  }, []);

  useEffect(() => {
    const { mapPreview, mapBoot } = document.documentElement.dataset;
    const last = mapPreview === "last";
    if (mapPreview !== "on" && !last && !mapBoot) return;
    const handOver = last ? standDownAtTheCeiling : standDownWhenTheMapShows;
    // The map may already have revealed, or published, before this hydrated.
    if (!last && performance.getEntriesByName(PINS_VISIBLE_EVENT).length > 0) {
      return handOver();
    }
    let stopWaiting: (() => void) | null = null;
    const onReveal = () => {
      stopWaiting ??= handOver();
    };
    const check = (frame: MapOpeningFrame | null) => {
      // The last map's picture shows this reader's own map, not the discs. Only another camera ends it.
      if (!frame || (last ? frameCameraMatchesPreview(frame, camera) : frameMatchesPreview(frame, discs, camera))) return;
      // The map will draw other prices from the same camera (a fuller venue
      // index has landed): the discs go, but the picture under them is still
      // the ground the map draws, so it stays until the map shows. Leaving it
      // put the loading frame back on bare paper until the reveal.
      if (
        ground &&
        document.documentElement.dataset.mapGround &&
        frameCameraMatchesPreview(frame, camera)
      ) {
        document.documentElement.dataset.mapPreviewDiscs = "off";
        return;
      }
      standDown();
    };
    check(readPublishedOpeningFrame());
    const onFrame = (event: Event) => check((event as CustomEvent<MapOpeningFrame>).detail ?? null);
    // The arrival turn: the picture and the discs turn with the camera, so the
    // ground stays under the reader instead of the loading paper. The picture
    // is drawn for a north-up screen, so on a screen whose turned corners
    // would see past its edge (the largest phones) it turns only as far as it
    // still covers, and the map's own frame takes the last degree or two at
    // the handoff. Standing down there left the loading frame on bare paper
    // for 2 to 3 s until the reveal.
    const earlyLayer = document.querySelector<HTMLElement>(".mapEarly");
    const onTurn = (event: Event) => {
      const bearing = (event as CustomEvent<number>).detail;
      if (typeof bearing !== "number" || !Number.isFinite(bearing)) return;
      let turn = bearing - camera.bearing;
      if (ground && document.documentElement.dataset.mapGround === "on") {
        // A phone's camera is padded to its free map. The wide picture covers the whole turn.
        turn = largestCoveredTurn(
          ground.rect,
          camera.pitch,
          window.innerWidth,
          window.innerHeight,
          turn,
          PHONE_OPENING_OFFSET_Y,
        );
      }
      // Set on the preview layers, never the root: a custom property on the root
      // restyles the whole document on every frame of the turn, and that cost
      // the engine about a second of its reveal on a phone.
      for (const layer of [groundRef.current, discsRef.current, earlyLayer]) {
        layer?.style.setProperty("--map-preview-bearing", `${turn}deg`);
      }
    };
    if (performance.getEntriesByName(PINS_VISIBLE_EVENT).length > 0) onReveal();
    // The picture was taken for one screen size and one theme.
    const { theme } = document.documentElement.dataset;
    const onTheme = new MutationObserver(() => {
      if (document.documentElement.dataset.theme !== theme) standDown();
    });
    if (last) {
      window.addEventListener("resize", standDown);
      onTheme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    }
    window.addEventListener(PINS_VISIBLE_EVENT, onReveal);
    window.addEventListener(MAP_OPENING_PREVIEW_RETRACT_EVENT, standDown);
    window.addEventListener(MAP_OPENING_PREVIEW_TURN_EVENT, onTurn);
    window.addEventListener(MAP_OPENING_FRAME_EVENT, onFrame);
    return () => {
      stopWaiting?.();
      onTheme.disconnect();
      window.removeEventListener("resize", standDown);
      window.removeEventListener(PINS_VISIBLE_EVENT, onReveal);
      window.removeEventListener(MAP_OPENING_PREVIEW_RETRACT_EVENT, standDown);
      window.removeEventListener(MAP_OPENING_PREVIEW_TURN_EVENT, onTurn);
      window.removeEventListener(MAP_OPENING_FRAME_EVENT, onFrame);
    };
  }, [discs, ground, camera]);

  if (discs.length === 0) return null;
  const pitch = `${camera.pitch}deg`;
  // The phone camera's padding (lib/phoneOpeningFrame.ts); mapOpeningPreview.css applies it on a phone only.
  const offsetY = `${PHONE_OPENING_OFFSET_Y}px`;
  return (
    <>
      {/* public/map-engine-boot.js puts the last map's picture here before hydration. */}
      <div className="mapLastPicture" aria-hidden="true" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
      {ground ? (
        <div
          ref={groundRef}
          className="mapOpeningGround"
          aria-hidden="true"
          style={
            {
              "--map-preview-pitch": pitch,
              "--map-opening-offset-y": offsetY,
            } as CSSProperties
          }
        >
          <div className="mapOpeningPreviewCamera">
            <div className="mapOpeningPreviewPlane">
              {[ground, ground.wide].map(({ rect, light, dark }) => (
                <span
                  key={light}
                  className="mapOpeningGroundPicture"
                  data-wide={rect === ground.rect ? undefined : ""}
                  style={
                    {
                      "--x": `${rect.x}px`,
                      "--y": `${rect.y}px`,
                      "--w": `${rect.width}px`,
                      "--h": `${rect.height}px`,
                      "--ground-light": `url("${light}")`,
                      "--ground-dark": `url("${dark}")`,
                      "--ground-soft-light": groundSoft?.[light] && `url("${groundSoft[light]}")`,
                      "--ground-soft-dark": groundSoft?.[dark] && `url("${groundSoft[dark]}")`,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
          </div>
        </div>
      ) : null}
      <div
        ref={discsRef}
        className="mapOpeningPreview"
        aria-hidden="true"
        style={{ "--map-preview-pitch": pitch, "--map-opening-offset-y": offsetY } as CSSProperties}
      >
        <div className="mapOpeningPreviewCamera">
        <div className="mapOpeningPreviewPlane">
          {discs.map((disc, index) => (
            <span
              key={disc.id}
              className="mapOpeningPreviewDisc"
              data-cluster-id={disc.id}
              style={
                {
                  "--x": `${disc.x}px`,
                  "--y": `${disc.y}px`,
                  "--figure-ink": FIGURE_INKS[disc.figureBand],
                  "--figure-size": `${donutFigureFontSize(disc.figure.length, DONUT_OUTER_RADIUS_LARGE)}px`,
                } as CSSProperties
              }
            >
              <span className="mapOpeningPreviewFrom">from</span>
              <span
                className="mapOpeningPreviewFigure"
                // The first price a reader sees, for the field and lab timings.
                {...(index === 0 ? { elementtiming: "map-first-price" } : {})}
              >
                {disc.figure}
              </span>
            </span>
          ))}
        </div>
        </div>
      </div>
    </>
  );
}
