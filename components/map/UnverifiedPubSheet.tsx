"use client";

import DogPolicy from "@/components/map/DogPolicy";
import { applyPlacesEnrichment } from "@/lib/venuePlacesEnrichment";

import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { VenueSheetExpandContext } from "@/components/mobile/mapSheetBrowseContext";
import { useBasePricePresence } from "@/components/map/pubmap/useBasePricePresence";
import { priceBand, priceBandAreaForVenue, priceBandNote } from "@/lib/priceBand";
import { ICON_SIZE } from "@/lib/iconScale";
import { ExternalLink, MapPin, Sparkles, Share2 } from "lucide-react";
import Link from "next/link";

import { useAuth } from "@/components/auth/AuthProvider";
import { useVenueShare } from "@/components/map/inspector/useVenueShare";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { countVenueSignal } from "@/lib/venueCounts";
import { walkOnMap } from "@/components/map/inspector/VenueDirectionsButton";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { Button } from "@/components/ui/button";
import PriceBadge from "@/components/PriceBadge";
import CommunityPriceReport from "@/components/map/CommunityPriceReport";
import LoggedPriceNote from "@/components/map/LoggedPriceNote";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import VenueHygiene from "@/components/map/VenueHygiene";
import VenueListedBuilding from "@/components/map/VenueListedBuilding";
import VenueWikidataHistory from "@/components/map/VenueWikidataHistory";
import VenueSheetPriceEntry from "@/components/map/inspector/VenueSheetPriceEntry";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { ClubMenuNote } from "@/components/drinks/ClubMenuNote";
import { PubHappyHour } from "@/components/offers/MapOfferIndex";
import VenueDealPrices from "@/components/map/VenueDealPrices";
import DealPriceComposer from "@/components/map/DealPriceComposer";
import ListedPriceLine from "@/components/map/inspector/ListedPriceLine";
import TrustPill from "@/components/ui/trust-pill";
import VenueSpoonsValueRow from "./inspector/VenueSpoonsValueRow";
import { lazyPanel } from "@/components/map/lazyPanel";
import { useVenueSheetOpened } from "@/components/map/useVenueSheetOpened";
import {
  freshestCommunityPrice,
  type CommunityPricesState,
} from "@/components/map/useCommunityPrices";

import type { CommunityPrice } from "@/lib/communityPrice";
import { basePubPrice } from "@/lib/basePubPrice";
import { loggedPricesSentence } from "@/lib/pintDropAgreement";
import type { PintTrustSignalFields } from "@/lib/pintTrust";
import type { VenueDropReadStatus } from "@/lib/venueDropRead";
import { PRICE_PENDING_LINE } from "@/lib/venuePriceLane";
import { DEFAULT_DRINK_LANE } from "@/lib/drinkLanes";
import type { Drink, DrinkCategory } from "@/lib/drinks";
import { parsePublicOverlay, type PublicHarvestOverlay } from "@/lib/harvestFold";
import { discardBody } from "@/lib/responseBody";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { SelectedBasePub } from "@/lib/mapVenueList";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { formatPrice, type Venue } from "@/lib/venues";
import type { PriceCurrency } from "@/lib/formatGbp";
import { osmPubFactsFromRow, type OsmPubFacts } from "@/lib/osmPubFacts";
import { type PlacesEnrichmentRecord } from "@/lib/placesEnrichment";
import { slimVenueToPin } from "@/lib/slimPins";
import { priceStandingFor, type ListedPriceInput } from "@/lib/priceTier";
import MapPlanAction from "./MapPlanAction";
import VenueOsmDetails from "./VenueOsmDetails";
import VenuePlacesDetails from "./VenuePlacesDetails";
import {
  drinkLensEmptyVenueNote,
  drinkLensPriceNoun,
  NO_ALCOHOL_LENS_PRICE_NOUN,
  type MapExperienceLens,
  type VenuePriceReadStatus,
} from "@/lib/mapExperienceLens";

import "./unverifiedPubSheet.css";

const NationalPubInvite = lazyPanel(
  () => import("./NationalPubInvite"), "The invitation could not open.", <p role="status">Opening invitation…</p>,
);

// A drinker's first report marks the base pin. Listed pints carry their own band.
const BaseMenuBasket = lazyPanel(() => import("@/components/food/MenuBasket"), "The drinks total could not open.");
const BaseDrinkMenu = lazyPanel(() => import("@/components/drinks/DrinkMenu"), "The menu could not open.");

type UnverifiedPubSheetProps = {
  pub: SelectedBasePub;
  priceRequested?: boolean;
  onExpand?: () => void;
  onPlan?: () => boolean;
  inPlan?: boolean;
  communityPrices: CommunityPricesState;
  /** This pub's Pint Drops, read once by `usePintDrops`. */
  dropPrice?: Partial<PintTrustSignalFields> | null;
  dropReadStatus?: VenueDropReadStatus;
  experienceLens?: MapExperienceLens;
  /** Selected-drink map lens (e.g. coffee). Never the no-alcohol experience. */
  drinkLensCategory?: DrinkCategory | null;
};

export function HarvestOverlayFields({ venueId, overlay }: { venueId: string; overlay: PublicHarvestOverlay }) {
  const hasLinks = Boolean(overlay.website || overlay.menuUrl);
  if (!hasLinks && !overlay.lore) return null;
  return (
    <div className="unverifiedPubOverlay">
      {hasLinks ? (
        <div className="unverifiedPubActions">
          {overlay.website ? (
            <a href={overlay.website} target="_blank" rel="noopener noreferrer">
              Pub website
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          ) : null}
          {overlay.menuUrl ? (
            <a href={overlay.menuUrl} target="_blank" rel="noopener noreferrer" onClick={() => countVenueSignal(venueId, "menu")}>
              Look at the menu
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ) : null}
      {overlay.lore ? (
        <div className="unverifiedPubLore">
          <p>{overlay.lore.fact}</p>
          <div className="unverifiedPubLoreMeta">
            <span>Web</span>
            <a href={overlay.lore.sourceRef} target="_blank" rel="noopener noreferrer">
              Source
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The heading, plus a note when OSM states the pub with no name. */
function UnverifiedPubName({ pub }: { pub: UkBasePub }) {
  return (
    <>
      <h2 className="unverifiedPubName">{pub.name}</h2>
      {pub.unnamed ? (
        <p className="unverifiedPubNameNote">
          We don&rsquo;t know this pub&rsquo;s name yet.
        </p>
      ) : null}
    </>
  );
}

function UnverifiedPubHeader({ pub, address, tag, readStatus, policy, searchedPint }: {
  pub: UkBasePub;
  searchedPint?: SelectedBasePub["searchedPint"];
  address: string;
  tag: string;
  readStatus: VenuePriceReadStatus;
  policy: ReactNode;
}) {
  return (
    <div className="unverifiedPubHead" aria-busy={readStatus === "loading" || readStatus === "idle"}>
      {tag ? (
        <span className="unverifiedPubTag">
          <Sparkles size={14} aria-hidden="true" />
          {tag}
        </span>
      ) : null}
      <UnverifiedPubName pub={pub} />
      {policy}
      {searchedPint ? (
        <div className="unverifiedPubMatch">
          {searchedPint.priceLabel ? <PriceBadge variant="current" size="compact">{searchedPint.priceLabel}</PriceBadge>
            : <span role="status">{searchedPint.message}</span>}
          <span>{searchedPint.label} · {searchedPint.serving ?? "Pint"}</span>
        </div>
      ) : null}
      {address ? (
        <p className="unverifiedPubAddress">
          <MapPin size={14} aria-hidden="true" />
          {address}
        </p>
      ) : null}
    </div>
  );
}

/** OSM facts read for this pub, never ones left over from the pub opened before it. */
function factsForPub(read: { id: string; facts: OsmPubFacts } | null, pubId: string): OsmPubFacts | undefined {
  return read && read.id === pubId ? read.facts : undefined;
}

/** Google Places content and OSM facts are more than a pin, so only a pub without either says the pin is all we know. */
function knownHereLead(placeNoun: string, venue: Venue): string {
  return venue.placesContent || venue.osmFacts
    ? `We know this ${placeNoun} is here.`
    : `We know this ${placeNoun} is here, and that is all we know.`;
}

/** What the sheet says in place of a figure. A shown price speaks for itself. */
function sheetTag(hasPrice: boolean, hasMenu: boolean, readStatus: VenuePriceReadStatus): string {
  if (hasPrice) return "";
  if (hasMenu) return "Menu prices";
  if (readStatus === "ready") return "No regular price yet";
  return readStatus === "degraded" ? "Prices unread" : "";
}

function sheetReadStatus(
  communityStatus: VenuePriceReadStatus,
  listed: { id: string; status: VenuePriceReadStatus } | null,
  pubId: string,
  experienceLens: MapExperienceLens,
  dropReadStatus: VenueDropReadStatus,
): VenuePriceReadStatus {
  if (experienceLens === "food") return communityStatus;
  const statuses = [
    communityStatus,
    listed?.id === pubId ? listed.status : "loading",
    dropReadStatus === "idle" ? "loading" : dropReadStatus === "unavailable" ? "degraded" : "ready",
  ] as const;
  return statuses.find((status) => status === "degraded") ?? statuses.find((status) => status !== "ready") ?? "ready";
}

function visibleListedPint(
  listed: { id: string; price: ListedPriceInput | null } | null,
  pubId: string,
): ListedPriceInput | null {
  if (!listed?.price || listed.id !== pubId) return null;
  const decision = priceStandingFor({ listed: listed.price });
  return decision.standing === "listed" ? listed.price : null;
}

/** The community reports the lens can show: none for food, the soft and alcohol-free drinks without alcohol, else the selected drink's. */
function lensCommunityRows(
  rows: readonly CommunityPrice[] | undefined,
  experienceLens: MapExperienceLens,
  drinkLensCategory: DrinkCategory | null,
): readonly CommunityPrice[] | undefined {
  if (experienceLens === "food") return undefined;
  if (experienceLens === "no-alcohol") {
    return rows?.filter(
      (row) =>
        row.drinkCategory === "soft-drink" ||
        row.drinkCategory === "alcohol-free",
    );
  }
  return drinkLensCategory
    ? rows?.filter((row) => row.drinkCategory === drinkLensCategory)
    : rows;
}

/** What the sheet says when it has no price to show: the lens's empty note, or what the read found. */
function NoPriceLead({
  readStatus,
  experienceLens,
  drinkLensCategory,
  placeNoun,
  venue,
}: {
  readStatus: VenuePriceReadStatus;
  experienceLens: MapExperienceLens;
  drinkLensCategory: DrinkCategory | null;
  placeNoun: string;
  venue: Venue;
}) {
  const pricesKnown = readStatus === "ready";
  if (experienceLens === "no-alcohol" && readStatus !== "degraded") {
    return (
      <p className="unverifiedPubLead">
        {drinkLensEmptyVenueNote(`regular ${NO_ALCOHOL_LENS_PRICE_NOUN}`, readStatus)}
      </p>
    );
  }
  if (drinkLensCategory) {
    return (
      <p className="unverifiedPubLead">
        {drinkLensEmptyVenueNote(`regular ${drinkLensPriceNoun(drinkLensCategory)}`, readStatus)}
      </p>
    );
  }
  if (pricesKnown && experienceLens === "food") {
    return (
      <p className="unverifiedPubLead">
        No food price recorded here.
      </p>
    );
  }
  if (pricesKnown) {
    return (
      <p className="unverifiedPubLead">
        {knownHereLead(placeNoun, venue)} No regular drink price has been logged here yet.
      </p>
    );
  }
  if (readStatus === "degraded") {
    return (
      <p className="unverifiedPubLead">
        We could not read what has been logged here just now. You can still add
        tonight&rsquo;s price below.
      </p>
    );
  }
  return null;
}

function BaseListedPint({ listed, placeNoun, area, note, currency = "GBP" }: { listed: ListedPriceInput; placeNoun: string; area: ReturnType<typeof priceBandAreaForVenue>; note: ReactNode; currency?: PriceCurrency }) {
  const decision = priceStandingFor({ listed });
  return (
    <>
      <p className="unverifiedPubLead">
        We know this {placeNoun} from OpenStreetMap.
      </p>
      <div className="contributorPrice">
        <TrustPill decision={decision} area={area} currency={currency} />
        <ListedPriceLine listed={listed} />
        {note}
      </div>
    </>
  );
}

/** The listed pint the overlay route carries, or null when it is not one. */
function listedPriceFromBody(value: unknown): ListedPriceInput | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.priceGbp !== "number" || typeof row.sourceUrl !== "string" || typeof row.observedAt !== "string") return null;
  return {
    priceGbp: row.priceGbp,
    sourceUrl: row.sourceUrl,
    observedAt: row.observedAt,
    publisher: typeof row.publisher === "string" ? row.publisher : null,
    ...(row.provenance === "first-party" || row.provenance === "third-party-reported" ? { provenance: row.provenance } : {}),
    ...(typeof row.checkedAt === "string" ? { checkedAt: row.checkedAt } : {}),
    ...(typeof row.drinkLabel === "string" ? { drinkLabel: row.drinkLabel } : {}),
    ...(typeof row.servingSize === "string" ? { servingSize: row.servingSize } : {}),
  };
}

function useBaseSheetEvidence(pubId: string) {
  const [overlay, setOverlay] = useState<PublicHarvestOverlay | null>(null);
  const [places, setPlaces] = useState<{ id: string; record: PlacesEnrichmentRecord } | null>(null);
  const [osm, setOsm] = useState<{ id: string; facts: OsmPubFacts } | null>(null);
  const [listed, setListed] = useState<{ id: string; price: ListedPriceInput | null; status: VenuePriceReadStatus } | null>(null);
  const [menu, setMenu] = useState<{ id: string; drinks: Drink[] } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        setOverlay(null);
        setListed(null);
        setMenu(null);
      }
    });
    (async () => {
      try {
        const res = await fetch(
          `/api/harvest-overlay?venueId=${encodeURIComponent(pubId)}`,
          { signal: controller.signal, headers: { accept: "application/json" } },
        );
        if (!res.ok) {
          discardBody(res);
          if (!controller.signal.aborted) setListed({ id: pubId, price: null, status: "degraded" });
          return;
        }
        const body = (await res.json()) as { overlay?: unknown; placesContent?: PlacesEnrichmentRecord; osmFacts?: unknown; listedPrice?: unknown; listedPriceStatus?: unknown; drinkMenu?: Drink[] };
        const listedPrice = listedPriceFromBody(body.listedPrice);
        if (!controller.signal.aborted) setListed({
          id: pubId,
          price: listedPrice,
          status: body.listedPriceStatus === "ready" || body.listedPriceStatus === "empty" ? "ready" : "degraded",
        });
        if (body.placesContent && !controller.signal.aborted) setPlaces({ id: pubId, record: body.placesContent });
        if (!controller.signal.aborted) setMenu({ id: pubId, drinks: Array.isArray(body.drinkMenu) ? body.drinkMenu : [] });
        const facts = osmPubFactsFromRow(body.osmFacts);
        if (facts && !controller.signal.aborted) setOsm({ id: pubId, facts });
        const parsed = parsePublicOverlay(body.overlay);
        if (!parsed) return;
        if (!controller.signal.aborted) setOverlay(parsed);
      } catch {
        if (!controller.signal.aborted) setListed({ id: pubId, price: null, status: "degraded" });
      }
    })();
    return () => controller.abort();
  }, [pubId]);

  return { overlay, places, osm, listed, menu };
}

function menuInView(menu: { id: string; drinks: Drink[] } | null, id: string, lens: MapExperienceLens, category: DrinkCategory | null) {
  if (menu?.id !== id || lens === "food") return [];
  if (lens === "no-alcohol") {
    return menu.drinks.filter((drink) =>
      drink.category === "soft-drink" || drink.category === "alcohol-free" || drink.alcoholType === "low-no");
  }
  return category ? menu.drinks.filter((drink) => drink.category === category) : menu.drinks;
}

function PublishedBaseMenu({ pub, drinks, open, onToggle, currency = "GBP" }: {
  pub: UkBasePub; drinks: Drink[]; open: boolean; onToggle: () => void; currency?: PriceCurrency;
}) {
  if (drinks.length === 0) return null;
  return (
    <div>
      <Button type="button" variant="secondary" aria-expanded={open} aria-controls="base-pub-drinks" onClick={onToggle}>
        {open ? "Hide drinks menu" : "Drinks menu"}
      </Button>
      <div id="base-pub-drinks">
        {open && pub.kind !== "club" ? <BaseMenuBasket key={pub.id} venueId={pub.id} food={[]} drinks={drinks} currency={currency} /> : null}
        {open ? <BaseDrinkMenu drinks={drinks} venueKind={pub.kind} venueId={pub.id} place={pub} venueName={pub.name} currency={currency} /> : null}
      </div>
    </div>
  );
}

function supportsInvitation(pub: UkBasePub): boolean {
  return !pub.unnamed && Boolean(pub.name.trim()) && !pub.curatedVenueId
    && isNationalBaseVenueId(pub.id) && isPublicRankablePub(pub);
}

function ClubSheet({ pub, experienceLens = "all", drinkLensCategory = null, onExpand }: UnverifiedPubSheetProps) {
  const [open, setOpen] = useState(false);
  const expand = useContext(VenueSheetExpandContext) ?? onExpand;
  const { menu } = useBaseSheetEvidence(pub.id);
  const drinks = menuInView(menu, pub.id, experienceLens, drinkLensCategory);
  const club = reviewedBaseClub(pub.id);
  const venue = slimVenueToPin({
    id: pub.id, name: pub.name, kind: "club", lat: pub.lat, lng: pub.lng, borough: "", cheapestPrice: null,
  });
  const { currentShareFeedback, shareVenue } = useVenueShare(venue, null, formatSelectionHint(pub.lat, pub.lng));
  return (
    <div className="unverifiedPub clubSheet">
      <div className="unverifiedPubHead">
        <span className="unverifiedPubTag">{club ? `Club · ${club.city}` : "Club"}</span>
        <UnverifiedPubName pub={pub} />
        <p className="unverifiedPubAddress"><MapPin size={14} aria-hidden="true" />{club?.shortAddress ?? pub.address}</p>
      </div>
      <div className="unverifiedPubActions" aria-label="Club actions">
        <Button variant="secondary" asChild>
          <a href={venueDirectionsUrl(pub, null)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${pub.name}`}
            onClick={(event) => {
              countVenueSignal(pub.id, "directions");
              walkOnMap(event, venue);
            }}>
            <MapPin size={ICON_SIZE.inline} aria-hidden="true" /> Directions
          </a>
        </Button>
        <Button variant="secondary" aria-label={`Share ${pub.name}`} onClick={() => { void shareVenue(); }}>
          <Share2 size={ICON_SIZE.inline} aria-hidden="true" /> Share
        </Button>
        <Button variant="secondary" asChild>
          <Link href={`/pubs/${encodeURIComponent(pub.id)}`} prefetch={false}>Club page</Link>
        </Button>
      </div>
      {currentShareFeedback && <p role={currentShareFeedback.tone === "error" ? "alert" : "status"}>{currentShareFeedback.text}</p>}
      {club && "menu" in club && <p className="unverifiedPubSource"><ClubMenuNote club={club} /></p>}
      <PublishedBaseMenu pub={pub} drinks={drinks} open={open} onToggle={() => {
        if (!open) expand?.();
        setOpen(!open);
      }} />
      {experienceLens === "all" && !drinkLensCategory && <PubHappyHour venueId={pub.id} />}
      <p className="unverifiedPubSource">
        Club location from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, ODbL. <DataCreditsLink />
      </p>
    </div>
  );
}

export default function UnverifiedPubSheet(props: UnverifiedPubSheetProps) {
  useVenueSheetOpened(props.pub.id, "uk_base");
  return props.pub.kind === "club" ? <ClubSheet key={props.pub.id} {...props} /> : <PubSheet {...props} />;
}

function PubSheet({
  pub,
  priceRequested = false,
  onExpand,
  onPlan,
  inPlan,
  communityPrices,
  dropPrice = null,
  dropReadStatus = "ready",
  experienceLens = "all",
  drinkLensCategory = null,
}: UnverifiedPubSheetProps) {
  const { user, loading: authLoading, configured: authConfigured } = useAuth();
  const [dealComposerOpen, setDealComposerOpen] = useState(false);
  const { overlay, places, osm, listed, menu } = useBaseSheetEvidence(pub.id);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuOpen = openMenuId === pub.id;
  const [inviteId, setInviteId] = useState<string | null>(null);
  const expandVenue = useContext(VenueSheetExpandContext) ?? onExpand;
  const canInvite = supportsInvitation(pub);
  const inviteOpen = canInvite && inviteId === pub.id;
  const osmFacts = factsForPub(osm, pub.id);
  const detailVenue = applyPlacesEnrichment({
    ...slimVenueToPin({ id: pub.id, name: pub.name, lat: pub.lat, lng: pub.lng, borough: "", cheapestPrice: null }),
    address: pub.address,
    osmFacts,
  }, places?.id === pub.id ? places.record : null);
  const { currentShareFeedback, shareVenue } = useVenueShare(detailVenue, null, formatSelectionHint(pub.lat, pub.lng));
  const communityStatus = communityPrices.venuePriceStatus.get(pub.id) ?? "idle";
  // The pint view reads every source. A drink lens asks for one drink, and its reports are the answer.
  const pintView = experienceLens === "all" && !drinkLensCategory;
  const readStatus = sheetReadStatus(communityStatus, listed, pub.id, experienceLens, pintView ? dropReadStatus : "ready");
  const rows = communityPrices.byVenueId.get(pub.id);
  const estimateIds = useMemo(() => pub.estimate ? [pub.id] : [], [pub.id, pub.estimate]);
  const estimateEvidence = useMemo(() => rows?.length ? new Map([[pub.id, JSON.stringify(rows)]]) : new Map<string, string>(), [pub.id, rows]);
  const presence = useBasePricePresence(estimateIds, estimateEvidence);
  const lensReport = freshestCommunityPrice(lensCommunityRows(rows, experienceLens, drinkLensCategory));
  const { lead, note, dropNote } = pintView
    ? basePubPrice({
        rows, drop: dropPrice, presence: presence.get(pub.id), readsAnswered: readStatus === "ready",
        listed: visibleListedPint(listed, pub.id), listedOnRecord: Boolean(pub.listedPint),
        estimate: pub.estimate ? { ...pub.estimate, basis: `${pub.estimate.basis}:${pub.estimate.detail}` } : null,
      })
    : { lead: lensReport ? { kind: "logged" as const, priceGbp: lensReport.priceGbp, report: lensReport } : { kind: "none" as const }, note: null, dropNote: null };
  // A base pub's id names no city, so the area answers null and the band is cut
  // from the whole dataset (review finding F-21). Taken once, so the plaque's
  // colour and its own sentence cannot come from two readings.
  const baseBandArea = priceBandAreaForVenue(pub.id, pub);
  const currency: PriceCurrency = pub.currency ?? "GBP";
  const basePriceBand = currency === "GBP" && lead.kind === "logged" && (lead.report?.drinkCategory ?? "beer") === "beer"
    ? priceBand(lead.priceGbp, baseBandArea) : null;
  const menuDrinks = menuInView(menu, pub.id, experienceLens, drinkLensCategory);
  const hasMenu = menuDrinks.length > 0;
  // OSM states a pub or a bar, and the sheet says which. Calling a bar a pub is
  // a claim a reader can check on the pavement outside.
  const placeNoun = pub.kind === "bar" ? "bar" : "pub";
  const loggedNote = note ? <LoggedPriceNote price={note} communityPrices={communityPrices} venueName={pub.name} currency={currency} />
    : dropNote ? <small>{loggedPricesSentence(dropNote, undefined, currency)}</small> : null;
  const searchedPint = pintView ? pub.searchedPint : undefined;
  const tag = sheetTag(Boolean(searchedPint) || lead.kind !== "none" || Boolean(loggedNote), hasMenu, readStatus);

  const priceEntry = (
    <VenueSheetPriceEntry
      key={pub.id}
      venueId={pub.id}
      venueName={pub.name}
      isPub
      communityPrices={communityPrices}
      canSubmitPrice={!authConfigured || Boolean(user)}
      showSignInGate
      focusSignIn={priceRequested}
      authLoading={authLoading}
      currency={currency}
      mapReach="mark"
      laneCategory={drinkLensCategory ?? DEFAULT_DRINK_LANE}
    />
  );

  return (
    <div className={canInvite ? "unverifiedPub unverifiedPubWithInvite" : "unverifiedPub"}>
      <UnverifiedPubHeader policy={<DogPolicy venue={detailVenue} />} pub={pub} address={detailVenue.address} tag={tag} readStatus={readStatus} searchedPint={searchedPint} />

      {priceRequested && priceEntry}

      <div className="unverifiedPubActions" aria-label="Public venue actions">
        <Button variant="secondary" asChild>
          <a href={venueDirectionsUrl(pub, null)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${pub.name}`}
            onClick={(event) => {
              countVenueSignal(pub.id, "directions");
              walkOnMap(event, { id: pub.id, name: pub.name, latitude: pub.lat, longitude: pub.lng });
            }}>
            <MapPin size={ICON_SIZE.inline} aria-hidden="true" /> Directions
          </a>
        </Button>
        <MapPlanAction key={pub.id} linkedId={pub.curatedVenueId} onPlan={onPlan} inPlan={inPlan} />
        {canInvite ? (
          <Button type="button" variant="secondary" aria-expanded={inviteOpen}
            onClick={() => {
              if (!inviteOpen) expandVenue?.();
              setInviteId(inviteOpen ? null : pub.id);
            }}>
            Meet here
          </Button>
        ) : null}
        <Button variant="secondary" aria-label={`Share ${pub.name}`} onClick={() => { void shareVenue(); }}>
          <Share2 size={ICON_SIZE.inline} aria-hidden="true" /> Share
        </Button>
        {!pub.unnamed ? (
          <Button variant="secondary" asChild>
            <Link href={`/pubs/${encodeURIComponent(pub.id)}`} prefetch={false}>Pub page</Link>
          </Button>
        ) : null}
      </div>
      {inviteOpen ? <NationalPubInvite pub={{ ...pub, address: detailVenue.address }} /> : null}
      {currentShareFeedback ? <p role={currentShareFeedback.tone === "error" ? "alert" : "status"}>{currentShareFeedback.text}</p> : null}

      {searchedPint && (searchedPint.priceLabel || searchedPint.pending) ? null : lead.kind === "logged" ? (
        <>
          <p className="unverifiedPubLead">
            We know this {placeNoun} from OpenStreetMap. Here are the prices we hold.
          </p>
          <div className="contributorPrice communityPriceRow">

            <PriceBadge
              variant="current"
              band={basePriceBand}
              // A national base pub names no city, so its band is cut from the
              // whole dataset and the sentence says so rather than implying
              // this pub's own town (review finding F-21).
              title={basePriceBand ? priceBandNote(basePriceBand, baseBandArea) : undefined}
            >
              {formatPrice(lead.priceGbp, currency)}
            </PriceBadge>
            {lead.report ? <CommunityPriceReport price={lead.report} communityPrices={communityPrices} venueName={pub.name} /> : null}
            {loggedNote}
          </div>
        </>
      ) : lead.kind === "listed" && !menuOpen ? (
        <BaseListedPint listed={lead.listed} placeNoun={placeNoun} area={baseBandArea} note={loggedNote} currency={currency} />
      ) : lead.kind === "estimate" || (loggedNote && lead.kind === "none") ? (
        <>
          {lead.kind === "none" && readStatus === "degraded" ? (
            <p className="unverifiedPubLead">We could not read every price here just now. You can still add tonight&rsquo;s price below.</p>
          ) : null}
          <div className="contributorPrice">
            {lead.kind === "estimate" ? <TrustPill decision={priceStandingFor({ estimate: lead.estimate })} area={baseBandArea} currency={currency} />
              : readStatus === "ready" || readStatus === "degraded" ? null : <span role="status">{PRICE_PENDING_LINE}</span>}
            {loggedNote}
          </div>
        </>
      ) : hasMenu ? null : (
        <NoPriceLead
          readStatus={readStatus}
          experienceLens={experienceLens}
          drinkLensCategory={drinkLensCategory}
          placeNoun={placeNoun}
          venue={detailVenue}
        />
      )}

      <PublishedBaseMenu
        pub={pub}
        drinks={menuDrinks}
        open={menuOpen}
        onToggle={() => {
          if (!menuOpen) expandVenue?.();
          setOpenMenuId(menuOpen ? null : pub.id);
        }}
        currency={currency}
      />
      <VenueDealPrices venueId={pub.id} experienceLens={experienceLens} drinkLensCategory={drinkLensCategory} />
      <VenuePlacesDetails dogInHeader venue={detailVenue} websiteLink />
      <VenueOsmDetails dogInHeader facts={detailVenue.osmFacts} />
      {overlay ? <HarvestOverlayFields venueId={pub.id} overlay={detailVenue.website ? { ...overlay, website: null } : overlay} /> : null}

      {!priceRequested && priceEntry}

      <details onToggle={(event) => setDealComposerOpen(event.currentTarget.open)}><summary>Log a timed deal</summary><DealPriceComposer venueId={pub.id} visible={dealComposerOpen} /></details>

      {/* What a tenner buys here, when this pub is one of the Wetherspoons the
          Spoons value ranking holds. Most of the pubs that ranking joins are
          base pins like this one, so the row lives on this sheet as well as on
          the curated Overview, and renders nothing for every other pub. */}
      <VenueSpoonsValueRow venueId={pub.id} visible={!drinkLensCategory} />
      {/* The FSA's rating for this OSM pub, through its own fhrs:id tag when it
          carries one (lib/fsaHygienePack.ts). Renders nothing otherwise. */}
      <VenueHygiene venueId={pub.id} venueName={pub.name} address={pub.address} />
      {/* Historic England's listing for this pub, when the NHLE join matched it
          (scripts/build_heritage_listings.mjs). Renders nothing otherwise. */}
      <VenueListedBuilding venueId={pub.id} venueName={pub.name} />
      {/* What Wikidata records about this pub, through its own OSM wikidata
          tag (lib/wikidataHistory.ts). Renders nothing otherwise. */}
      <VenueWikidataHistory venueId={pub.id} venueName={pub.name} />

      {/* ODbL requires attribution wherever these pins are publicly displayed
          (data/osm/uk/README.md), and it is also the honest provenance line:
          the pub's existence is sourced, its price is not. */}
      <p className="unverifiedPubSource">
        {placeNoun === "bar" ? "Bar" : "Pub"} location from{" "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap contributors
        </a>
        , ODbL. Prices never come from OpenStreetMap. <DataCreditsLink />
      </p>
    </div>
  );
}
