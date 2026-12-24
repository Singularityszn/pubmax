import { Share, X } from "lucide-react";
import type { ReactNode } from "react";
import { PubSignFallbackSlot } from "@/components/wild/PubSignSlot";

import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { groupDrinksByCategory, isDemoDrinkProvenance, type Drink } from "@/lib/drinks";
import { drinkMenuKey } from "@/lib/drinkMenuIdentity";
import { formatGbp } from "@/lib/formatGbp";
import { nearestLandmarksIn } from "@/lib/landmarkVenueProximity";
import { landmarks } from "@/lib/landmarks";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { presentableNightOutPlaceDescription } from "@/lib/nightOutPlaceContract.mjs";
import { planPubReturnPath } from "@/lib/planAccountGate";
import { pintDisplayName, pubPintRows } from "@/lib/pubPintRows";
import { readableVenueAddress, venueAreaLabel } from "@/lib/venueDisplay";
import { venueExternalActions } from "@/lib/venueExternalActions";
import { tabsForVenue, type TabKey } from "@/lib/venueInspectorTabs";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl, venuePriceContributionUrl } from "@/lib/venueMapUrl";
import { venueAmenityStatus, type Venue } from "@/lib/venues";
import { amenityChipsFor } from "./inspector/amenityChipsFor";

import VenueHero from "./inspector/VenueHero";
import VenueSectionTabs from "./inspector/VenueSectionTabs";
import "./openingVenueInspector.css";

const iconButton = buttonVariants({ variant: "secondary", shape: "pill", size: "icon" });

function OpeningMenu({ drinks }: { drinks: Drink[] }) {
  return groupDrinksByCategory(drinks.filter((item) => !isDemoDrinkProvenance(item.provenance))).map(({ category, label, drinks }, index) => (
    <details key={category} open={index === 0} suppressHydrationWarning>
      <summary>{label} ({drinks.length})</summary>
      {drinks.map((item) => (
        <div key={drinkMenuKey(item)} className="openingPubPint">
          <span>{pintDisplayName(item.name)}<small>{item.servingSize || "Measure not listed"}</small></span>
          <PriceBadge>{formatGbp(item.priceGbp)}</PriceBadge>
        </div>
      ))}
    </details>
  ));
}

export default function OpeningVenueInspector({ venue, index, drink, figure, drinks }: {
  venue: Venue;
  index: number;
  drink: string;
  figure: string;
  drinks: Drink[];
}) {
  const { id, name, address, latitude, longitude, primaryBorough, locality, kind, imageUrl } = venue;
  const panelId = `early-venue-${index}`;
  const titleId = `early-venue-title-${index}`;
  const prefix = `${panelId}-`;
  const pints = pubPintRows(venue.prices);
  const headline = pints.find((pint) => formatGbp(pint.price) === figure);
  const tabs = tabsForVenue(kind);
  const plan = isPublicRankablePub(venue) && !isNationalBaseVenueId(id)
    ? planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=pub`, { acceptedVenueId: id, cityId: cityIdFromVenueId(id) ?? "london" })
    : null;
  const links = venueExternalActions(venue).filter((link) => link.kind !== "book" || link.tier === "direct");
  const nearby = nearestLandmarksIn([longitude, latitude], 3, 0.75, landmarks);
  const story = presentableNightOutPlaceDescription(venue.description);
  const amenities = amenityChipsFor(venue, venueAmenityStatus(venue)).filter((chip) => chip.status === "known-true");
  const addressText = readableVenueAddress(address).replace(/ (?=\d[a-z]{2}$)/i, "\u00a0");
  const addressInOverview = !amenities.length && !links.length;
  const content: Record<TabKey, ReactNode> = {
    overview: (
      <>
        {amenities.length ? <p>{amenities.map((chip) => chip.label).join(" · ")}</p> : null}
        {addressInOverview ? <address>{addressText || venueAreaLabel(venue)}</address> : null}
        <div className="openingPubLinks">
          {links.map(({ kind, href, label }) => <a key={kind} href={href} target="_blank" rel="noopener noreferrer">{label}</a>)}
        </div>
      </>
    ),
    pints: (
      <>
        <h4>Pint prices</h4>
        {pints.map((pint) => <div key={pint.name} className="openingPubPint">{pint.name}<PintPriceBadge venueId={id} priceGbp={pint.price} /></div>)}
      </>
    ),
    menu: (
      <>
        <h4>On the bar</h4>
        <OpeningMenu drinks={drinks} />
        <div className="openingPubLinks">
          {links.filter((link) => link.kind !== "book").map(({ kind, href, label }) => <a key={kind} href={href} target="_blank" rel="noopener noreferrer">{label}</a>)}
        </div>
      </>
    ),
    story: (
      <>
        {story ? <p>{story}</p> : null}
        {nearby.length ? <h4>Around here</h4> : null}
        {nearby.map(({ landmark }) => <details key={landmark.id} suppressHydrationWarning>
          <summary>{landmark.name}</summary>
          <p>{landmark.history}</p>
          <a href={landmark.source.url} target="_blank" rel="noopener noreferrer">{landmark.source.label}</a>
        </details>)}
        {!story && !nearby.length ? <p>We have no story for this pub yet.</p> : null}
      </>
    ),
  };

  return (
    <section id={panelId} className="mapEarlyDetail openingPub" data-venue-id={id} data-figure={figure}
      popover="auto" role="dialog" aria-labelledby={titleId} suppressHydrationWarning>
      <div className="openingPubBody">
        <VenueHero
          venue={{ id, name, address, latitude, longitude, primaryBorough, locality, kind, imageUrl }}
          titleId={titleId}
          directionsAddress={addressInOverview ? null : addressText}
          photoFallback={<PubSignFallbackSlot name={name}>{null}</PubSignFallbackSlot>}
          actions={<div className="venueHeroActions">
            <button type="button" aria-label="Close pub details" className={iconButton}
              popoverTarget={panelId} popoverTargetAction="hide"><X size={20} aria-hidden="true" /></button>
            <button type="button" className={iconButton} data-share-pub={venueMapUrl(id)} aria-label={`Share ${name}`}>
              <Share size={20} aria-hidden="true" />
            </button>
          </div>}
          price={<span>
            {headline ? <PintPriceBadge size="display" priceGbp={headline.price} venueId={id} label={figure} /> : <PriceBadge size="display">{figure}</PriceBadge>}
            <small>{pintDisplayName(drink)} · Pint</small>
          </span>}
          logLink={<a href={venuePriceContributionUrl(id)} className={buttonVariants({ variant: "secondary", className: "venueHeroLog" })}>{LOG_PRICE_DOOR_LABEL}</a>}
        />
        <VenueSectionTabs tabs={tabs} tab="overview" prefix={prefix} />
        {tabs.map(({ key }) => (
          <div key={key} role="tabpanel" className="venueTabPanel" data-section={key} tabIndex={0}
            id={`${prefix}venuePanel-${key}`} aria-labelledby={`${prefix}venueTab-${key}`} hidden={key !== "overview"} suppressHydrationWarning>
            {content[key]}
          </div>
        ))}
      </div>
      <div className="mapEarlyActions">
        <span role="status" suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
        {plan ? <a className={buttonVariants({ size: "large", shape: "pill" })} href={plan}>Add to plan</a> : null}
      </div>
    </section>
  );
}
