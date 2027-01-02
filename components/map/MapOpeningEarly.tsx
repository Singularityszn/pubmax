import PriceBadge from "@/components/PriceBadge";
import type { CSSProperties } from "react";
import { MAP_OPENING_PREVIEW_CAMERA } from "@/lib/mapOpeningPreview";
import { PHONE_OPENING_OFFSET_Y } from "@/lib/phoneOpeningFrame";
import type { OpeningPricedVenue } from "@/lib/mapOpeningPricedVenues";
import type { openingPriceEvidence } from "@/lib/mapOpeningPriceEvidence";
import OpeningVenueInspector from "./OpeningVenueInspector";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { Drink } from "@/lib/drinks";
import type { Venue } from "@/lib/venues";

type EarlyVenue = OpeningPricedVenue & NonNullable<ReturnType<typeof openingPriceEvidence>> & { detail?: Venue; drinks?: Drink[] };

const css = `
.mapEarly { display:none; position:fixed; inset:0; z-index:22; pointer-events:none; container-type:size; }
@media (max-width:440px) and (max-height:960px) and (orientation:portrait) {
  @supports selector(:popover-open) {
    html[data-map-preview="on"][data-map-ground="on"] .mapEarly { display:block; }
    html[data-map-preview="on"][data-map-ground="on"]:has(.mapEarly) :is(.mapSkeleton, .mapLoading, .mapEarlyButton) { touch-action:none; }
    html[data-map-preview="on"][data-map-ground="on"]:has(.mapEarly) .mapOpeningPreview { visibility:hidden; }
    html[data-map-preview="on"][data-map-ground="on"]:not([data-map-preview-discs="off"]):has(.mapEarly) .mapCanvasWrap { pointer-events:none; }
    html[data-map-preview="on"][data-map-ground="on"]:not([data-map-preview-discs="off"]):has(.mapEarly) .mapSoftRetry { pointer-events:auto; }
    html[data-map-preview="on"][data-map-ground="on"]:not([data-map-preview-discs="off"]):has(.mapEarly) .fairPintCard { max-height:calc(50dvh - 148px - env(safe-area-inset-bottom, 0px)); }
  }
}
/* A phone too large for the street picture shows the same buttons over the discs, which also say prices no button has. */
@media (max-width:640px) {
  @supports selector(:popover-open) {
    html[data-map-preview="on"]:not([data-map-ground="on"]) .mapEarly { display:block; }
  }
}
/* Keep the pins laid out under the loader on phones and during the wide opening preview. */
@media (max-width:640px) {
  html:not([data-map-boot]) .mapLoading ~ .mapCanvasWrap .maplibregl-canvas-container { opacity:0; }
}
@media (min-width:641px) {
  html[data-map-preview="on"]:not([data-map-boot]) .mapLoading ~ .mapCanvasWrap .maplibregl-canvas-container { opacity:0; }
  .mapEarlyNote { display:none; }
  @supports selector(:popover-open) {
    html[data-map-preview="on"]:has(.mapEarly) .mapOpeningPreview { visibility:hidden; }
    html[data-map-preview="on"] .mapEarly { display:block; --offset-y:0px !important; }
  }
}
@media (min-width:1024px) {
  .mapEarly { left:var(--desktop-split-list-width); }
}
html[data-map-preview-discs="off"] .mapEarly { display:none !important; }
.mapEarlyCamera { position:absolute; inset:0; perspective:150cqh; perspective-origin:50% calc(50% + var(--offset-y)); }
.mapEarlyPlane { position:absolute; left:50%; top:calc(50% + var(--offset-y)); width:0; height:0; transform:rotateX(var(--pitch)) rotateZ(calc(-1 * var(--map-preview-bearing, 0deg))) translate(var(--map-pan-x, 0), var(--map-pan-y, 0)); transform-style:preserve-3d; }
.mapEarlyButton { position:absolute; left:-32px; top:-32px; width:64px; height:64px; padding:0; border:0; border-radius:50%; background:transparent; color:var(--ink); pointer-events:auto; transform:translate3d(var(--x),var(--y),0) rotateZ(var(--map-preview-bearing, 0deg)) rotateX(calc(-1 * var(--pitch))); }
.mapEarlyFigure { display:grid; place-items:center; width:fit-content; min-width:44px; aspect-ratio:1; margin:auto; padding:4px; border:2px solid; border-radius:50%; background:var(--paper); font-size:12px; font-weight:700; }
.mapEarlyButton:focus-visible { outline:3px solid var(--coral); outline-offset:0; }
.mapEarlyNote { position:absolute; left:12px; top:12px; padding:6px 10px; border-radius:8px; background:var(--paper); color:var(--ink); font-size:12px; }
/* London's note stands below the opening search, when the page shows one. */
@media (max-width:640px) {
  html:not([data-map-search="off"]) .mapEarly > .mapEarlyNote { top:calc(var(--mobile-map-top) + var(--mobile-map-bar-h)); }
}
.mapBoot { overflow:hidden; }
/* Past the edge of the street picture a dragged map shows paper, not the loading line under it. */
html[data-map-boot="pubs"] .mapBoot { background:var(--paper); }
html[data-theme="dark"][data-map-boot="pubs"] .mapBoot { background:var(--ink-deep); }
html[data-map-moved] .mapOpeningGroundPicture { visibility:hidden; }
.mapBoot .maplibregl-control-container { display:none; }
.mapEarlyButton.mapEarlyOnMap { left:0; top:0; }
html[data-map-boot="shown"] .mapEarly { display:block; }
html[data-map-boot="shown"] .mapEarlyCamera { display:none; }
html[data-map-boot] .mapStage { z-index:auto; }
html[data-map-boot] .mapCanvasWrap { pointer-events:none; }
html[data-map-boot="held"] .mapCanvasWrap .maplibregl-canvas { pointer-events:auto; }
.mapHeldPrices ~ .donut-cluster-marker { visibility:hidden; }
html[data-map-boot] .mapSoftRetry { pointer-events:auto; }
html[data-map-boot="adopted"] .mapEarly { display:block; }
html[data-map-boot] .mapOpeningGround { display:block; }
html[data-map-boot] :is(.mapCanvasSkeleton, .mapCanvasWrap .maplibreMap) { background:transparent !important; }
html[data-map-boot] .mapLoading { align-content:end; padding-bottom:calc(env(safe-area-inset-bottom, 0px) + 112px); background:transparent; }
html[data-map-boot] .mapLoading :is(.pintLoaderFill, .pintLoaderBubble) { animation:none; }
html:is([data-map-boot="pubs"],[data-map-boot="held"]) .mapLoading:not(:has(.mapLoadingSlow)) { opacity:0; }
.mapEarlyDetail:not(.openingPub) { position:fixed; inset:auto 12px 90px; width:auto; max-width:440px; max-height:65vh; overflow:auto; margin:0 auto; box-sizing:border-box; padding:18px; border:1px solid var(--line); border-radius:14px; background:var(--paper); color:var(--ink); }
.mapEarlyDetail:not(.openingPub) h2 { margin:0 0 8px; font-size:1.2rem; }
.mapEarlyDetail:not(.openingPub) p { margin:8px 0; }
.mapEarlyDetail:not(.openingPub) a { display:inline-flex; min-height:44px; align-items:center; color:var(--color-text); font-weight:600; text-decoration:underline; text-underline-offset:0.18em; }
.mapEarlyDetail { overflow-wrap:anywhere; overscroll-behavior:contain; }
`;

const NOTE = "Loading more pubs.";

/**
 * `note` is a city's own place for the note on the map plane, or null when it
 * has none (lib/cityMapOpening.ts). London passes nothing and keeps its corner.
 */
export default function MapOpeningEarly({ venues, pitch = MAP_OPENING_PREVIEW_CAMERA.pitch, note }: {
  venues: readonly EarlyVenue[];
  pitch?: number;
  note?: { x: number; y: number } | null;
}) {
  if (!venues.length) return null;
  return (
    <>
      <style>{css}</style>
      <div className={note === undefined ? "mapEarly" : "mapEarly mapEarlyCity"} aria-label="Priced pubs while the map loads" style={{ "--pitch": `${pitch}deg`, "--offset-y": `${PHONE_OPENING_OFFSET_Y}px` } as CSSProperties}>
        {note === undefined ? <div className="mapEarlyNote">{NOTE}</div> : null}
        <div className="mapEarlyCamera"><div className="mapEarlyPlane">
          {note ? <div className="mapEarlyNote" style={{ "--x": `${note.x}px`, "--y": `${note.y}px` } as CSSProperties}>{NOTE}</div> : null}
          {venues.map((venue, index) => (
            <button
              key={venue.id}
              type="button"
              className="mapEarlyButton"
              data-venue-id={venue.id}
              data-lng={venue.lng}
              data-lat={venue.lat}
              popoverTarget={`early-venue-${index}`}
              aria-label={`${venue.name}, ${venue.figure}. Show price details`}
              style={{ "--x": `${venue.x}px`, "--y": `${venue.y}px` } as CSSProperties}
            >
              <span className="mapEarlyFigure" {...(index === 0 ? { elementtiming: "map-first-price" } : {})}>{venue.figure}</span>
            </button>
          ))}
        </div></div>
      </div>
      {venues.map((venue, index) => venue.detail ? (
        <OpeningVenueInspector key={venue.id} venue={venue.detail} drinks={venue.drinks ?? []} index={index} drink={venue.drink} figure={venue.figure} />
      ) : (
        <div key={venue.id} id={`early-venue-${index}`} className="mapEarlyDetail" data-venue-id={venue.id} data-figure={venue.figure} popover="auto" role="dialog" aria-labelledby={`early-venue-title-${index}`}>
          <h2 id={`early-venue-title-${index}`}>{venue.name}</h2>
          <p><PriceBadge>{venue.figure}</PriceBadge> · {venue.drink}</p>
          <a href={venueMapUrl(venue.id)}>See more</a>
        </div>
      ))}
    </>
  );
}
