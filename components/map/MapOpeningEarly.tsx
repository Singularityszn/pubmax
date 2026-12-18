import PriceBadge from "@/components/PriceBadge";
import type { CSSProperties } from "react";
import { MAP_OPENING_PREVIEW_CAMERA } from "@/lib/mapOpeningPreview";
import { PHONE_OPENING_OFFSET_Y } from "@/lib/phoneOpeningFrame";
import type { OpeningPricedVenue } from "@/lib/mapOpeningPricedVenues";
import type { openingPriceEvidence } from "@/lib/mapOpeningPriceEvidence";
import { X } from "lucide-react";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { formatGbp } from "@/lib/formatGbp";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { planPubReturnPath } from "@/lib/planAccountGate";
import { pintDisplayName, pubPintRows } from "@/lib/pubPintRows";
import { readableVenueAddress, venueAreaLabel } from "@/lib/venueDisplay";
import { venueExternalActions } from "@/lib/venueExternalActions";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl, venuePriceContributionUrl } from "@/lib/venueMapUrl";
import type { Venue } from "@/lib/venues";

type EarlyVenue = OpeningPricedVenue & NonNullable<ReturnType<typeof openingPriceEvidence>> & { detail?: Venue };

const css = `
.mapEarly { display:none; position:fixed; inset:0; z-index:22; pointer-events:none; container-type:size; }
@media (max-width:440px) and (max-height:960px) and (orientation:portrait) {
  @supports selector(:popover-open) {
    html[data-map-preview="on"][data-map-ground="on"] .mapEarly { display:block; }
    html[data-map-preview="on"][data-map-ground="on"]:has(.mapEarly) .mapOpeningPreview { visibility:hidden; }
    html[data-map-preview="on"][data-map-ground="on"]:not([data-map-preview-discs="off"]):has(.mapEarly) .mapCanvasWrap { pointer-events:none; }
    html[data-map-preview="on"][data-map-ground="on"]:not([data-map-preview-discs="off"]):has(.mapEarly) .mapSoftRetry { pointer-events:auto; }
    html[data-map-preview="on"][data-map-ground="on"]:not([data-map-preview-discs="off"]):has(.mapEarly) .fairPintCard { max-height:calc(50dvh - 148px - env(safe-area-inset-bottom, 0px)); }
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
.mapEarlyPlane { position:absolute; left:50%; top:calc(50% + var(--offset-y)); width:0; height:0; transform:rotateX(var(--pitch)) rotateZ(calc(-1 * var(--map-preview-bearing, 0deg))); transform-style:preserve-3d; }
.mapEarlyButton { position:absolute; left:-32px; top:-32px; width:64px; height:64px; padding:0; border:0; border-radius:50%; background:transparent; color:var(--ink); pointer-events:auto; transform:translate3d(var(--x),var(--y),0) rotateZ(var(--map-preview-bearing, 0deg)) rotateX(calc(-1 * var(--pitch))); }
.mapEarlyFigure { display:grid; place-items:center; width:fit-content; min-width:44px; aspect-ratio:1; margin:auto; padding:4px; border:2px solid; border-radius:50%; background:var(--paper); font-size:12px; font-weight:700; }
.mapEarlyButton:focus-visible { outline:3px solid var(--coral); outline-offset:0; }
.mapEarlyNote { position:absolute; left:12px; top:12px; padding:6px 10px; border-radius:8px; background:var(--paper); color:var(--ink); font-size:12px; }
.mapBoot { overflow:hidden; }
.mapBoot .maplibregl-control-container { display:none; }
.mapEarlyButton.mapEarlyOnMap { left:0; top:0; }
html[data-map-boot="shown"] .mapEarly { display:block; }
html[data-map-boot="shown"] .mapEarlyCamera { display:none; }
html[data-map-boot] .mapStage { z-index:auto; }
html[data-map-boot] .mapCanvasWrap { pointer-events:none; }
html[data-map-boot] .mapSoftRetry { pointer-events:auto; }
html[data-map-boot="adopted"] .mapEarly { display:block; }
html[data-map-boot] .mapOpeningGround { display:block; }
html[data-map-boot] :is(.mapCanvasSkeleton, .mapCanvasWrap .maplibreMap) { background:transparent !important; }
html[data-map-boot] .mapLoading { align-content:end; padding-bottom:calc(env(safe-area-inset-bottom, 0px) + 112px); background:transparent; }
html[data-map-boot] .mapLoading :is(.pintLoaderFill, .pintLoaderBubble) { animation:none; }
html:is([data-map-boot="pubs"],[data-map-boot="held"]) .mapLoading:not(:has(.mapLoadingSlow)) { opacity:0; }
.mapEarlyDetail { position:fixed; inset:auto 12px 90px; width:auto; max-width:440px; max-height:65vh; overflow:auto; margin:0 auto; box-sizing:border-box; padding:18px; border:1px solid var(--line); border-radius:14px; background:var(--paper); color:var(--ink); }
.mapEarlyDetail h2 { margin:0 0 8px; font-size:1.2rem; }
.mapEarlyDetail p { margin:8px 0; }
.mapEarlyDetail a:not(.uiButton) { display:inline-flex; min-height:44px; align-items:center; color:var(--color-text); font-weight:600; text-decoration:underline; text-underline-offset:0.18em; }
.mapEarlyDetail { overflow-wrap:anywhere; overscroll-behavior:contain; }
.mapEarlyDetail header, .mapEarlyPint { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.mapEarlyDetail header h2 { margin:0; font-size:1.4rem; line-height:1.18; }
.mapEarlyDetail header button { flex:none; }
.mapEarlyDetail address { font-style:normal; color:var(--ink-soft); }
.mapEarlyPint { border-top:1px solid var(--line); padding-block:12px; font-weight:600; }
.mapEarlyDetail address + .mapEarlyPint { margin-top:16px; }
.mapEarlyActions { display:flex; flex-wrap:wrap; gap:8px; margin-top:6px; }
.mapEarlyActions a { flex:1 0 auto; }
.mapEarlyLinks { display:flex; flex-wrap:wrap; gap:0 18px; margin-top:6px; font-size:0.875rem; }
.mapEarlyDetail summary { cursor:pointer; min-height:44px; padding-block:10px; }
`;

function OpeningPub({ venue, index }: { venue: EarlyVenue; index: number }) {
  const { detail, id, drink } = venue;
  const title = <h2 id={`early-venue-title-${index}`}>{venue.name}</h2>;
  if (!detail) return (
    <>
      {title}
      <p><PriceBadge>{venue.figure}</PriceBadge> · {drink}</p>
      <a href={venueMapUrl(id)}>Open full details</a>
    </>
  );
  const more = pubPintRows(detail.prices).filter((row) => row.name.toLowerCase() !== drink.toLowerCase());
  const links = venueExternalActions(detail).filter((link) => link.kind !== "book" || link.tier === "direct");
  const plan = isPublicRankablePub(detail) && !isNationalBaseVenueId(id)
    ? planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=pub`, { acceptedVenueId: id, cityId: cityIdFromVenueId(id) ?? "london" })
    : null;
  return (
    <>
      <header>
        {title}
        <button type="button" aria-label="Close pub details" className={buttonVariants({ variant: "secondary", size: "icon", shape: "pill" })}
          popoverTarget={`early-venue-${index}`} popoverTargetAction="hide"><X size={20} aria-hidden="true" /></button>
      </header>
      <address>{readableVenueAddress(detail.address) || venueAreaLabel(detail)}</address>
      <div className="mapEarlyPint"><span>{pintDisplayName(drink)} · Pint</span><PriceBadge>{venue.figure}</PriceBadge></div>
      {more.length > 0 ? (
        <details>
          <summary>More pint prices</summary>
          {more.map(({ name, price }) => <div key={name} className="mapEarlyPint">{name}<PriceBadge>{formatGbp(price)}</PriceBadge></div>)}
        </details>
      ) : null}
      <div className="mapEarlyActions">
        <a className={buttonVariants({ variant: "secondary" })} href={venueDirectionsUrl(venue, null, { mode: "walking" })} target="_blank" rel="noopener noreferrer">Directions</a>
        {plan ? <a className={buttonVariants()} href={plan}>Add to plan</a> : null}
      </div>
      <div className="mapEarlyLinks">
        <a href={venuePriceContributionUrl(id)}>Log what you paid</a>
        {links.map(({ kind, href, label }) => <a key={kind} href={href} target="_blank" rel="noopener noreferrer">{label}</a>)}
      </div>
    </>
  );
}

export default function MapOpeningEarly({ venues }: { venues: readonly EarlyVenue[] }) {
  if (!venues.length) return null;
  return (
    <>
      <style>{css}</style>
      <div className="mapEarly" aria-label="Priced pubs while the map loads" style={{ "--pitch": `${MAP_OPENING_PREVIEW_CAMERA.pitch}deg`, "--offset-y": `${PHONE_OPENING_OFFSET_Y}px` } as CSSProperties}>
        <div className="mapEarlyNote">More pubs are loading.</div>
        <div className="mapEarlyCamera"><div className="mapEarlyPlane">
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
      {venues.map((venue, index) => (
        <div key={venue.id} id={`early-venue-${index}`} className="mapEarlyDetail" data-venue-id={venue.id} data-figure={venue.figure} popover="auto" role="dialog" aria-labelledby={`early-venue-title-${index}`}>
          <OpeningPub venue={venue} index={index} />
        </div>
      ))}
    </>
  );
}
