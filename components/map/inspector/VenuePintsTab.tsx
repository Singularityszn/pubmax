"use client";

import { Button } from "@/components/ui/button";
import DealPriceComposer from "@/components/map/DealPriceComposer";
import { PlusCircle, Quote } from "lucide-react";

import type { Venue } from "@/lib/venues";
import type { LastPintDecision } from "@/lib/tfl";
import type { DropWithPhotos, PintDropsState } from "@/components/map/usePintDrops";
import { lazyPanel } from "@/components/map/lazyPanel";
import PintDropMessage from "@/components/map/PintDropMessage";
import { usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import NearbyPints from "./NearbyPints";
import VenuePriceStory, { type VenuePriceStoryLens } from "@/components/map/VenuePriceStory";
import { DROP_READ_UNAVAILABLE_LINE } from "@/lib/firstDropNudge";
import { PRICE_PENDING_LINE } from "@/lib/venuePriceLane";
import type { TabKey } from "@/lib/venueInspectorTabs";
import DutyCensusAfterLog from "@/components/census/DutyCensusAfterLog";
import { PriceAlertOffer } from "@/components/profile/PriceAlertPref";
import PintDropsList from "./PintDropsList";
import { pubPintRows } from "@/lib/pubPintRows";
import { isUnderFivePintPrice } from "@/lib/priceAlert";

const PintDropComposer = lazyPanel(
  () => import("@/components/map/PintDropComposer"),
  "The price form did not open. Check your signal.",
);

export default function VenuePintsTab({
  venue,
  tab,
  pintDrops,
  drops,
  lastTrainDecision,
  onComposerOpen,
  lens = null,
  isLondon = false,
  returnArea = null,
}: {
  venue: Venue;
  tab: TabKey;
  pintDrops: PintDropsState;
  drops: DropWithPhotos[];
  lastTrainDecision: LastPintDecision | null;
  /** Opening the price form asks the phone sheet for room. */
  onComposerOpen?: () => void;
  /** The named pint or other drink selected on the map. */
  lens?: VenuePriceStoryLens | null;
  isLondon?: boolean;
  returnArea?: string | null;
}) {
  const { composerOpen, setComposerOpen, dealComposerOpen, setDealComposerOpen, dropMsg, reportDrop } = pintDrops;
  const readStatus = pintDrops.venueDropStatus.get(venue.id) ?? "idle";
  const emptyMessage = readStatus === "ready" ? undefined
    : readStatus === "unavailable" ? DROP_READ_UNAVAILABLE_LINE : PRICE_PENDING_LINE;
  const pintRows = pubPintRows(venue.prices ?? []);
  const hasDisplayedPrice = venue.hasRecordedPrice === true ||
    typeof venue.latestContributorPrice === "number" || pintRows.length > 0;
  const hasUnderFivePint = isLondon && pintRows.some((row) => isUnderFivePintPrice(row.price));
  const hasDemoDrops = drops.some((drop) => drop.provenance === "demo");
  return (
    <>
      {!composerOpen && isPublicRankablePub(venue) ? (
        <NearbyPints
          key={venue.id}
          venueId={venue.id}
          rows={isLondon && usesLondonPriceIndex(venue.id) ? pintRows : null}
          preferred={lens?.category === "beer" && lens.price?.servingSize === "pint" ? lens.price.drinkLabel : undefined}
        />
      ) : null}
      {/* Desktop docked panel (N3): price history sits beside the
          Pint Drops list in a two-column layout instead of stacking. This
          wrapper is a no-op on mobile (venueSheet.css only grids it ≥1024px);
          on mobile the two children still stack in document order exactly as
          before. An open composer stacks at every width (--composing). */}
      <div className={composerOpen ? "venuePintsCols venuePintsCols--composing" : "venuePintsCols"}>
        {composerOpen ? (
          dealComposerOpen ? <DealPriceComposer venueId={venue.id} visible={tab === "pints"} onClose={() => setDealComposerOpen(false)} /> : (
            <div>
              <Button type="button" variant="secondary" onClick={() => setDealComposerOpen(true)}>Log a timed deal</Button>
              <PintDropComposer venueId={venue.id} state={pintDrops} venueName={venue.name} lastTrainDecision={lastTrainDecision} recordedPintGbp={venue.cheapestPrice} />
            </div>
          )
        ) : (
          <VenuePriceStory
            venue={venue}
            drops={drops}
            emptyMessage={emptyMessage}
            hasDisplayedPrice={hasDisplayedPrice}
            lens={lens}
            onPriceChanged={() => {
              onComposerOpen?.();
              setComposerOpen(true);
            }}
          />
        )}
        <section className="pintDrops">
          <div className="inspectorTitle">
            <Quote size={16} />
            <span>Recent prices</span>
          </div>
          {hasDemoDrops ? (
            <div className="demoDataNote">
              <span>Demo data</span>
              These are example Pint Drops for the walkthrough. Real ones work the same
              way.
            </div>
          ) : null}
          {composerOpen ? null : (
            <div className="logDropBar">
              <button
                className="logDropBtn"
                onClick={() => {
                  onComposerOpen?.();
                  setComposerOpen(true);
                }}
                aria-label={`Log what you paid at ${venue.name}`}
              >
                <PlusCircle size={16} /> Log what you paid
              </button>
            </div>
          )}
          {/* Not inside the bar: the phone bar is sticky, so a tall receipt
              in it covers the sheet's title and close button. */}
          {!composerOpen && dropMsg ? <PintDropMessage msg={dropMsg} block /> : null}
          {!composerOpen && dropMsg?.ok && dropMsg.census ? <DutyCensusAfterLog /> : null}
          {drops.length === 0 && (emptyMessage !== undefined || !hasDisplayedPrice) ? (
            <p className="description muted" role="status">
              {emptyMessage ?? "No Pint Drops here yet."}
            </p>
          ) : drops.length > 0 ? (
            <PintDropsList
              venue={venue}
              drops={drops}
              lastTrainDecision={lastTrainDecision}
              reportDrop={reportDrop}
            />
          ) : null}
        </section>
        {!composerOpen && hasUnderFivePint ? (
          <PriceAlertOffer venueId={venue.id} venueName={venue.name} returnArea={returnArea} />
        ) : null}
      </div>
    </>
  );
}
