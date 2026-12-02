"use client";

import VerifiedContributorMark from "@/components/profile/VerifiedContributorMark";

import VenueImage from "@/components/media/VenueImage";
import PintDropWithLine from "@/components/map/composer/PintDropWithLine";
import StarRating from "@/components/ratings/StarRating";
import { useWithSummaries, type WithSummaryMap } from "@/components/map/composer/useWithSummaries";
import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { ProvenanceChip } from "@/components/map/venueInspectorBits";
import { Flag } from "lucide-react";

import { RECEIPT_PHOTO_LABEL, isUncheckedPrice } from "@/lib/pintDropReceipt";
import { drinkMeasureName, measureIsPint } from "@/lib/drinkMeasure";
import { formatPrice, type Venue } from "@/lib/venues";
import { priceAgeFor } from "@/lib/priceTier";
import { lastTrainBadge } from "@/lib/lastTrainBadge";
import type { LastPintDecision } from "@/lib/tfl";
import type { DropWithPhotos, PintDropsState } from "@/components/map/usePintDrops";

/**
 * The measure a row NAMES, or "" when it is the ordinary pint.
 *
 * Battle test D04: a half is held out of every pint lane, so this list is where
 * it still speaks. It has to say WHICH measure, because the figure beside it is
 * the price of that serving and of nothing else. A pint says nothing, because
 * every other row on the list is one and repeating the word on all of them
 * would make the exception harder to see rather than easier.
 */
function nonPintMeasureName(drop: DropWithPhotos): string {
  if (measureIsPint(drop.measure)) return "";
  return drinkMeasureName(drop.measure, drop.measureLabel);
}

export default function PintDropsList({
  venue,
  drops,
  lastTrainDecision,
  reportDrop,
  withSummaries,
}: {
  venue: Venue;
  drops: DropWithPhotos[];
  lastTrainDecision: LastPintDecision | null;
  reportDrop: PintDropsState["reportDrop"];
  /** Injected by a test; the list otherwise reads them itself. */
  withSummaries?: WithSummaryMap;
}) {
  // ONE read for the whole list, after the drops paint: a card never waits
  // for its "with" line, and a failed read prints none.
  const read = useWithSummaries(drops);
  const summaries = withSummaries ?? read;
  return (
    <div className="dropList">
      {drops.map((drop) => {
        const hasPhotos = Boolean(
          drop.pintPhotoUrl || drop.venuePhotoUrl || drop.receiptPhotoUrl,
        );
        // Honest transport-context stamp (IDEAS A5 / Wave G1): prefer
        // fields captured on the drop at compose time; fall back to the
        // live Getting-home session for older rows that never stored them.
        // See lib/lastTrainBadge.ts — no live kind / leave-by → no badge.
        const withSummary = summaries.get(drop.id);
        const unchecked = isUncheckedPrice(drop);
        const aging = !drop.optimistic && drop.provenance !== "demo" && priceAgeFor("drinker", drop.createdAt) === "aging";
        const trainBadge = lastTrainBadge(
          drop.createdAt,
          drop.leaveByIso ?? lastTrainDecision?.leaveByIso,
          drop.lastTrainDecision ?? lastTrainDecision?.decision,
        );
        return (
          <article
            key={drop.id}
            className={hasPhotos ? "dropCard instaPint" : "dropCard"}
          >
            <div className="dropHead">
              <span className="dropHandle">
                {drop.handle}
                {drop.verifiedContributor ? <span className="verifiedContributorDropMark"><VerifiedContributorMark /></span> : null}
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                {/* One price look: a pint wears its band, any other measure
                    stays on the neutral plaque (components/PriceBadge.tsx).
                    So does an UNCHECKED pint: colour means the price band and
                    never trust, and a figure nobody has checked is not given
                    one (captain decision 9). */}
                {drop.priceGbp === null ? null : measureIsPint(drop.measure) && !unchecked && !drop.optimistic ? (
                  <PintPriceBadge priceGbp={drop.priceGbp} venueId={venue.id} aging={aging} />
                ) : (
                  <PriceBadge aging={aging}>{formatPrice(drop.priceGbp)}</PriceBadge>
                )}
                {drop.optimistic || drop.priceGbp !== null ? null : <ProvenanceChip provenance={drop.provenance} />}
              </span>
            </div>
            {drop.optimistic ? (
              <p className="dropCaption" role={drop.optimistic.state === "failed" ? "alert" : "status"}>
                {drop.optimistic.state === "failed" ? "Not saved. " : "Saving. "}
                {drop.optimistic.message}
              </p>
            ) : null}
            {/* InstaPint: the pint + the cheeky bar selfie shown as a
                framed image pair (Instagram-ish), the note/tags below as a
                caption. A single photo fills the frame; a drop with no
                photo still reads fine as a text card (the block is skipped). */}
            {hasPhotos ? (
              <div className="instaFrame">
                {drop.pintPhotoUrl ? (
                  <figure className="instaShot">
                    <VenueImage
                      className="dropPhoto"
                      sources={[{ url: drop.pintPhotoUrl, provenance: "community" }]}
                      alt={`Pint at ${venue.name} shared by ${drop.handle}`}
                      width={480}
                      height={480}
                    />
                    <figcaption>the pint</figcaption>
                  </figure>
                ) : null}
                {drop.venuePhotoUrl ? (
                  <figure className="instaShot">
                    <VenueImage
                      className="dropPhoto"
                      sources={[{ url: drop.venuePhotoUrl, provenance: "community" }]}
                      alt={`${drop.handle} at the bar at ${venue.name}`}
                      width={480}
                      height={480}
                    />
                    <figcaption>at the bar</figcaption>
                  </figure>
                ) : null}
                {/* THE BILL, on the row of the drop it backs (captain 7 Sept
                    2026). It is evidence rather than a picture of the night, so
                    it wears the plainest caption of the three: the word the
                    reader is looking for. */}
                {drop.receiptPhotoUrl ? (
                  <figure className="instaShot">
                    <VenueImage
                      className="dropPhoto"
                      sources={[{ url: drop.receiptPhotoUrl, provenance: "community" }]}
                      alt={`The bill at ${venue.name}`}
                      width={480}
                      height={480}
                    />
                    <figcaption>{RECEIPT_PHOTO_LABEL}</figcaption>
                  </figure>
                ) : null}
              </div>
            ) : null}
            {drop.passedDownNote ? (
              <p className="dropCaption">{drop.passedDownNote}</p>
            ) : null}
            {/* "with @sam" after consent, "with 1 person" before it, and
                nothing when nobody is tagged (lib/pintDropWithTags.ts). */}
            {withSummary ? (
              <PintDropWithLine summary={withSummary} className="dropCaption dropWithLine" />
            ) : null}
            {drop.vibeTags && drop.vibeTags.length > 0 ? (
              <div className="dropVibeTags">
                {drop.vibeTags.map((tag) => (
                  <span key={tag} className="vibeChip small">
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
            <div className="dropFoot">
              <small>
                {drop.rating !== undefined ? (
                  <StarRating
                    value={drop.rating}
                    label={`${drop.handle} rated it`}
                    size="sm"
                    className="dropStars"
                  />
                ) : null}
                {[nonPintMeasureName(drop), drop.drink, drop.era]
                  .filter(Boolean)
                  .join(" · ") || "Visit report"}
                {trainBadge ? (
                  <span className="trainBadge" data-tone={trainBadge.tone}>
                    {trainBadge.label}
                  </span>
                ) : null}
              </small>
              {drop.provenance !== "demo" && !drop.optimistic ? (
                <button
                  type="button"
                  className="reportBtn"
                  onClick={() => reportDrop(venue.id, drop.id)}
                  aria-label={`Report Pint Drop by ${drop.handle}`}
                >
                  <Flag size={14} /> Report
                </button>
              ) : null}
            </div>
          </article>
        );
      })}
    </div>
  );
}
