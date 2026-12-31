import DogPolicy from "@/components/map/DogPolicy";
import { placesRecordForVenue } from "@/lib/placesEnrichment.server";
import { osmFactsForOsmIds } from "@/lib/osmPubFacts.server";
import { listedZeroDrink } from "@/lib/listedZeroDrink";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { clubMetadata, renderClub } from "./ClubPage";
import PlaceMenuPage, { placeMenuMetadata } from "./PlaceMenuPage";
import { placeWithMenu } from "@/lib/menuPlaces";
import type { MenuPlace } from "@/lib/ukMenuLocations";
import { PubOffers } from "@/components/offers/OfferWindow";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import NearbyPubs, { nearbyPubs, pricedNearbyPubs, pubGuides } from "./NearbyPubs";
import { withinWait } from "./withinWait";

import earlierDates from "@/data/earlier_menu_dates.json";
import EarlierMenus from "./EarlierMenus";
import { IrishMenuExtras } from "./IrishMenuExtras";
import { brunchBarAfterMiss } from "@/lib/irishMenuExtras.server";
import BrunchPage from "./BrunchPage";
import { displayDrinkName } from "@/components/listing/displayCase";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import { PintPriceBadge } from "@/components/PriceBadge";
import { LedgerLiveProvider, LedgerReadAloud } from "@/components/ledger/LedgerLive";
import ShareWithFamilyButton from "@/components/ledger/ShareWithFamilyButton";
import VenueImage from "@/components/media/VenueImage";
import PendingLink from "@/components/nav/PendingLink";
import SiteNav from "@/components/nav/SiteNav";
import WarmMapWhenIdle from "@/components/nav/WarmMapWhenIdle";
import OperatorRailPanel from "@/components/operators/OperatorRailPanel";
import PubWhatsOn from "@/components/operators/PubWhatsOn";
import JsonLd from "@/components/seo/JsonLd";
import PubMapClickScript from "@/components/pubs/PubMapClickScript";
import PubPageActions from "@/components/pubs/PubPageActions";
import PubRewards from "@/components/pubs/PubRewards";
import PubVisitProvider from "@/components/pubs/PubVisitProvider";
import BookingClickAnalytics from "@/components/pubs/BookingClickAnalytics";
import PubLotReviews from "@/components/pubs/PubLotReviews";
import PubSocialPosts from "@/components/pubs/PubSocialPosts";
import RankThisPub from "@/components/pubs/RankThisPub";
import PubPageSaveReturn from "@/components/savedpubs/PubSaveReturn";
import SaveToListControl from "@/components/savedpubs/SaveToListControl";
import Screen from "@/components/ui/screen";
import VenueReadUnavailable from "@/components/venue/VenueReadUnavailable";

import LastOrdersBellSlot from "@/components/wild/LastOrdersBellSlot";
import { BRAND_NAME } from "@/lib/brandNaming";
import { branchMenuWithPints, DrinkPricesSection, DrinkPricesUnlessLogged, pintsOutsideMenu } from "./DrinkPricesSection";
import { searchPubPages, type SearchPubPage } from "@/lib/searchPubPages.server";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { planPubReturnPath } from "@/lib/planAccountGate";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { canonicalOsmId } from "@/lib/harvestFold";
import { readPublishedPubPrice } from "@/lib/publishedPubPrice.server";
import { readBasePubLog, readVenuePintDisplay, readVenuePintDisplays, readVenueReport, slimBasePub, type VenuePintDisplay } from "@/lib/venuePintDisplay.server";

import { isLondonVenueId, LONDON_VENUE_ID_PREFIX } from "@/lib/londonVenueShards";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { isBeerPintBundleRow } from "@/lib/beerPintServing";
import { log } from "@/lib/log";
import { slimVenueToPin } from "@/lib/slimPins";
import { isListedMenuRow } from "@/lib/ukPriceBundle";
import { cityGuideForPub } from "@/lib/ukTownPints.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { getListedBuilding } from "@/lib/heritageListings";
import { HTML_LIMITED_BOTS } from "@/lib/htmlLimitedBots.mjs";
import { priceBandLabel, type PriceBand } from "@/lib/priceBand";
import { priceStandingFor } from "@/lib/priceTier";
import { pintDisplayName, pubPintRows } from "@/lib/pubPintRows";
import { heldPubPrices, withPubSentRows } from "@/lib/pubSentPrices.server";
import { pintShareCardImageUrl, pintShareCardVenue, pintShareMetadata, PINT_SHARE_CARD_PARAM } from "@/lib/pintShare";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isIrelandBaseId, ukBaseIdFor, type UkBasePub } from "@/lib/ukBasePubs";
import { lookupCanonicalVenueId } from "@/lib/venueAliases";
import { lookupVenueDetail, type VenueDetailLookupResult } from "@/lib/venueDetailIndex";
import { redirectLegacyVenuePage, redirectMergedVenueId } from "@/lib/venuePermalinkRedirect";
import { presentableVenueDescription } from "@/lib/venueDescription";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { mapSearchPostcode, mapSearchStreet } from "@/lib/mapSearchIndex";
import { drinkCategoryFromText } from "@/lib/drinkCategoryFromText";
import { isCoffeeLabel } from "@/lib/nearCheapestAnything.server";
import { headlineDrink } from "@/lib/headlineDrink";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";
import { nearestNightAreaForViewport } from "@/lib/nightAreas";
import { isBusinessVenueKind, isPublicRankablePub, isPubVenueKind, venueKindLabel, venueKindNoun } from "@/lib/venueKindFilters";
import { venueJsonLd } from "./venueJsonLd";
import AddToThisPub from "./AddToThisPub";
import BoardSection from "./BoardSection";
import LinkedDetails from "./LinkedDetails";
import NoiseNote from "./NoiseNote";
import PriceRecordSection from "./PriceRecordSection";
import SearchPageLinks from "./SearchPageLinks";
import NextPubs, { boroughGuide, topCheaper } from "./NextPubs";
import { pricedTitle } from "./pricedTitle";
import { formatRecordedPriceDay, PubPint, type ShownPintRead, type StoredPint } from "./PubPint";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { venueMapUrl, venuePriceContributionUrl, venueShareMapUrl } from "@/lib/venueMapUrl";
import { formatPrice, venueAmenityStatus, type Venue } from "@/lib/venues";
import { confirmedPubClosure } from "@/lib/verifiedClosedPubs";

import "@/components/wild/pubSign.css";
import PubVisit from "./PubVisit";
import "./pubPage.css";
import "./pubVisit.css";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const BANDS: readonly PriceBand[] = ["cheap", "average", "expensive"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const AMENITIES: ReadonlyArray<{ key: keyof Venue["amenities"]; label: string }> = [
  { key: "food", label: "Serves food" },
  { key: "beerGarden", label: "Beer garden" },
  { key: "liveSports", label: "Live sports" },
  { key: "liveMusic", label: "Live music" },
  { key: "pubQuiz", label: "Pub quiz" },
  { key: "cocktails", label: "Cocktails" },
  { key: "nonAlcoholic", label: "Low or no alcohol" },
  { key: "darts", label: "Darts" },
  { key: "pool", label: "Pool" },
  { key: "karaoke", label: "Karaoke" },
  { key: "happyHour", label: "Happy hour" },
];
const SHOWN_PINTS = 6;
const datedMenus = new Map(Object.entries(earlierDates));

function PubMenuHistory({ id }: { id: string }) {
  const dates = datedMenus.get(id);
  return dates ? <EarlierMenus key={id} venueId={id} dates={dates} /> : null;
}

function hoursLine(windows: Array<{ opens: string; closes: string }> | undefined): string {
  if (windows === undefined) return "Not stated";
  if (windows.length === 0) return "Closed";
  return windows.map((window) => `${window.opens} to ${window.closes}`).join(", ");
}

async function BaseDogPolicy({ id }: { id: string }) {
  const [osmFacts, placesContent] = await Promise.all([osmFactsForOsmIds([id]), placesRecordForVenue(id)]);
  return <DogPolicy venue={{ osmFacts: osmFacts ?? undefined, placesContent: placesContent ?? undefined }} />;
}

/** Where "Plan a night" opens the planner on this pub, or null for a place that a Plan cannot stop at. */
function pubPlanHref(venue: Venue): Route | null {
  if (!isPublicRankablePub(venue) || isNationalBaseVenueId(venue.id)) return null;
  return planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=pub`, {
    acceptedVenueId: venue.id, cityId: cityIdFromVenueId(venue.id) ?? "london",
  }) as Route;
}

function shortlistAreaForVenue(venue: Venue) {
  return !cityIdFromVenueId(venue.id) && !isNationalBaseVenueId(venue.id) && isPublicRankablePub(venue)
    ? nearestNightAreaForViewport("london", [venue.longitude, venue.latitude])
    : null;
}

const sentPrices = cache((venueId: string) => withinWait(heldPubPrices(venueId), []));

// Metadata and the visible drink list must use the same read within a request.
const resolvePublishedPrice = cache(async (venue: Venue) => {
  const record = await readPublishedPubPrice(venue, await sentPrices(venue.id));
  const recorded = pubPintRows(venue.prices);
  const branchMenu = branchMenuWithPints(record.prices.rows, recorded);
  const pints = branchMenu ? recorded : pintsOutsideMenu(record.prices.rows, recorded);
  const shownPints = pints.slice(0, SHOWN_PINTS);
  const zero = record.prices.status === "ready" ? listedZeroDrink(record.prices.rows) : null;
  return { ...record, zero, branchMenu, shownPints, more: pints.length - shownPints.length };
});

function withinPintWait(read: Promise<{ pint: VenuePintDisplay | null; logged?: readonly number[] }>) {
  return withinWait<ShownPintRead>(read.then((shown) => ({ answered: true, ...shown })), { answered: false });
}

const shownPint = cache((venueId: string) => withinPintWait(
  Promise.all([readVenuePintDisplay(venueId, { heldLogs: true }), readVenueReport(venueId)]).then(([pint, logged]) => ({ pint, logged })),
));

/** The answer, for a robot that reads one finished page. Null for all others, who never wait for it. */
async function readForRobot<Answer>(read: Promise<Answer>) {
  return HTML_LIMITED_BOTS.test((await headers()).get("user-agent") ?? "") ? read : null;
}

function shownBasePint(pub: UkBasePub) {
  return withinPintWait(Promise.all([readVenuePintDisplays([slimBasePub(pub)], { heldLogs: true }), readBasePubLog(pub)])
    .then(([pints, logged]) => ({ pint: pints.get(pub.id) ?? null, logged })));
}

function storedPint(recorded: StoredPint | null, estimateGbp: number | null | undefined): StoredPint | null {
  return recorded ?? (estimateGbp ? { priceGbp: estimateGbp, observedOn: null, estimated: true } : null);
}

/** The borough or city guide that lists this pub. The page still answers without it. */
async function pubGuide(pub: Pick<Venue, "id" | "name" | "kind">, borough: string | null | undefined) {
  if (borough || !isPublicRankablePub(pub)) return boroughGuide(borough);
  return cityGuideForPub(pub.id).catch((error) => {
    log("error", "city_guide.unread", { error: error instanceof Error ? error.message : String(error) });
    return null;
  });
}

/** The figure that a share or a comparison may use. An estimate is not one. */
async function observedPint(shown: Promise<ShownPintRead>, recorded: number | null) {
  const read = await shown;
  return read.answered && read.pint && !read.pint.estimated ? read.pint.priceGbp : recorded;
}

/** The listed pint, or null where the finished page shows a different price. */
function listedPintShown<Pint extends { priceGbp: number }>(listed: Pint | null, finished: ShownPintRead | null): Pint | null {
  const shown = finished?.answered ? finished.pint : null;
  return !shown || shown.priceGbp === listed?.priceGbp ? listed : null;
}

type PubPageRead = VenueDetailLookupResult | { status: "base"; pub: UkBasePub } |
  { status: "menu"; place: MenuPlace };

const lookupPubPage = cache(async (id: string): Promise<PubPageRead> => {
  const londonId = isLondonVenueId(id);
  if (!londonId && !isNationalBaseVenueId(id)) return lookupVenueDetail(id);
  if (!canonicalOsmId(id)) return { status: "missing" };
  const baseId = londonId ? ukBaseIdFor(id.slice(LONDON_VENUE_ID_PREFIX.length)) : id;
  const alias = await lookupCanonicalVenueId(baseId);
  if (alias.status === "unavailable") return alias;
  if (!isNationalBaseVenueId(alias.venueId)) return lookupVenueDetail(alias.venueId);

  const read = await lookupUkBasePub(alias.venueId);
  // Never shadow a pub, a redirect or an unavailable read with a place menu.
  if (londonId && alias.venueId === baseId && read.status === "missing") {
    const place = placeWithMenu(id);
    if (place) return { status: "menu", place };
  }
  if (read.status !== "ready") return read;
  const { pub } = read;
  if (pub.curatedVenueId) {
    const curated = await lookupVenueDetail(pub.curatedVenueId);
    if (curated.status === "found" || curated.status === "unavailable") return curated;
  }
  return { status: "base", pub };
});

function PubPriceSections({ venueId, venueName, record }: {
  venueName: string;
  venueId: string;
  record: Awaited<ReturnType<typeof resolvePublishedPrice>>;
}) {
  const { prices, shownPints, more, branchMenu } = record;
  if (branchMenu) return <DrinkPricesSection venueName={venueName} prices={prices} branchMenu={branchMenu} hasPriceRecord pintAnchor />;
  return (
    <>
      <DrinkPricesSection venueName={venueName} prices={prices} hasPriceRecord pintAnchor={shownPints.length === 0} />
      {shownPints.length > 0 ? (
        <section className="pubPage__section" aria-labelledby="pub-pints-title">
          <h2 id="pub-pints-title">Pints and prices</h2>
          <ul className="pubPage__pints">
            {shownPints.map((pint) => (
              <li key={pint.name}>
                <div><span>{pint.name}</span></div>
                <PintPriceBadge priceGbp={pint.price} venueId={venueId} />
              </li>
            ))}
          </ul>
          {more > 0 ? (
            <Link<string> className="pubPage__more" href={venueMapUrl(venueId)} prefetch={false}>
              {more} more on the map
            </Link>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

function pubPriceLink(prices: Awaited<ReturnType<typeof ukPriceBundleRowsFor>>, hasPints = false) {
  if (prices.status === "ready" && prices.rows.some(isListedMenuRow)) {
    return <a data-pub-action="prices" href="#pub-drinks-title">Drink prices</a>;
  }
  return hasPints ? <a data-pub-action="prices" href="#pub-pints-title">Pint prices</a> : null;
}

function PubDeals({ venueId }: { venueId: string }) {
  const pub = publishedOffers.find((offer) => offer.venueId === venueId);
  const branch = untimedBranchOffers(venueId);
  if (!pub && !branch) return null;
  return <Suspense fallback={null}><PubOffers key={venueId} pub={pub} branch={branch} /></Suspense>;
}

/** The national pub as the structured data of a curated page names it. */
function basePubVenue({ id, name, address, lat, lng, kind }: UkBasePub, page: SearchPubPage) {
  return { ...slimVenueToPin({ id, name, lat, lng, kind, borough: page.borough ?? "", cheapestPrice: null }), address, locality: page.town };
}

async function renderBasePub(pub: UkBasePub, prices: Awaited<ReturnType<typeof ukPriceBundleRowsFor>> | { status: "ready" | "empty" | "unavailable"; rows: UkPriceBundleRow[] }, page?: SearchPubPage) {
  const currency = pub.currency ?? "GBP";
  const zero = prices.status === "ready" ? listedZeroDrink(prices.rows) : null;
  const priceLink = pubPriceLink(prices);
  const pint = pub.listedPint;
  const priceGbp = pint ? pint[0] / 100 : null;
  const shown = basePint(pub);
  const [finished, guide] = await Promise.all([readForRobot(shown), pubGuide(pub, page?.borough)]);
  const mapHref = venueShareMapUrl(pub.id, formatSelectionHint(pub.lat, pub.lng));
  return (
    <main id="main" className="pubPage">
      <SiteNav active="pubs" />
      {page ? <JsonLd data={venueJsonLd(basePubVenue(pub, page), null, listedPintShown(page.pint ? { ...page.pint, publisher: null } : null, finished))} /> : null}
      <PubMapClickScript />
      <WarmMapWhenIdle href={mapHref} />
      <BookingClickAnalytics venueId={pub.id} />
      <div className="pubPage__inner">
        <Screen
          as="section"
          kicker={page && (page.borough ?? page.town)}
          title={pub.name}
          titleId="pub-title"
          answer={<div className="pubPage__answer">
            <Suspense fallback={null}><BaseDogPolicy id={pub.id} /></Suspense>
            {pub.id === "venue-ie-n10983896409" && (
              <p className="pubPage__note">The castle reported a temporary closure on 29 December 2026. Check before visiting.</p>
            )}
            {pub.id === "venue-ie-n1423559526" && (
              <p className="pubPage__note">The November 2025 menu lists separate day and late-night prices. Check today’s rates with the bar.</p>
            )}
            <PubPint venueId={pub.id} place={pub} shown={shown} finished={finished} currency={currency} stored={storedPint(
              pint && priceGbp !== null ? { priceGbp, observedOn: pint[1] } : null, pub.estimate?.priceGbp,
            )} />
            {pub.kind === "pub" && !pub.unnamed && (
              <PubVisitProvider venueId={pub.id} venueName={pub.name}>
                <PubPageActions key={pub.id} pub={{
                  id: pub.id, name: pub.name, latitude: pub.lat, longitude: pub.lng, priceGbp,
                }} logHref={venuePriceContributionUrl(pub.id)} shownPriceGbp={observedPint(shown, priceGbp)} />
              </PubVisitProvider>
            )}
            {priceLink ? (
              <ul className="pubPage__facts" aria-label="At a glance">
                <li>{priceLink}</li>
                {pub.address ? <li>{pub.address}</li> : null}
              </ul>
            ) : pub.address && <p>{pub.address}</p>}
          </div>}
          primary={<Link<string> data-pub-action="map" href={mapHref} prefetch={false}>Open on the map</Link>}
        />
        <NextPubs guide={guide} />
        {zero && <p className="pubPage__note">Alcohol-free option · {zero.name}</p>}
        <PubWhatsOn venueId={pub.id} />
        <PubDeals venueId={pub.id} />
        {currency === "EUR" && <IrishMenuExtras id={pub.id} />}
        <DrinkPricesUnlessLogged prices={prices} mapLink={{ venueName: pub.name, href: mapHref }} hasPriceRecord={!!pint} shown={shown} finished={finished} pintAnchor currency={currency} />
        <PubMenuHistory id={pub.id} />
        {!pub.unnamed ? (
          <VenueImage className="pubPage__hero venueImage--cover" sources={[]} alt="" venueName={pub.name} />
        ) : null}
        {page ? <SearchPageLinks page={page} /> : null}
        <p className="pubPage__note">
          Location from OpenStreetMap contributors. <DataCreditsLink className="pubPage__more" />
        </p>
      </div>
    </main>
  );
}

const englishList = new Intl.ListFormat("en-GB");
const alternatives = new Intl.ListFormat("en-GB", { type: "disjunction" });

function searchLocation(venue: Venue, area: string, postcode: string | undefined) {
  const place = [area, postcode].filter(Boolean).join(" ");
  const street = mapSearchStreet(venue.address, area)?.replace(/\s+-$/, "");
  const usefulStreet = street && street.length <= 46 && street.toLowerCase() !== venue.name.toLowerCase()
    && !/^(?:the|(?:\d+[a-z]? )?london)$/i.test(street);
  if (usefulStreet) return `${venue.name} at ${street}, ${place}`;
  return /\bin\b/i.test(venue.name) ? `${venue.name}, ${place}` : `${venue.name} in ${place}`;
}

function menuExamples(rows: readonly UkPriceBundleRow[]) {
  let coffee: string | undefined, tea: string | undefined, soft: string | undefined;
  for (const row of rows) {
    if (row.standing !== "listed" || !row.sourceUrl || !row.observedAt) continue;
    const name = headlineDrink(row.drinkLabel);
    if (!name || name.length > 28 || /[!\u2014|<>]|kcal|^\W|soft drinks|long island/i.test(name)) continue;
    if (/^(?:coffee & tea|pint of|selection of|btl)\b/i.test(name)) continue;
    if (row.category === "coffee" && isCoffeeLabel(name)) coffee ??= name;
    else if ((row.category === "other" || row.category === "soft-drink") && /\btea$/i.test(name)) tea ??= name;
    else if (row.category === "soft-drink" && drinkCategoryFromText(name) === "soft-drink") soft ??= name;
    if (coffee && tea && soft) break;
  }
  return [coffee, tea, soft].filter((name): name is string => Boolean(name)).map(displayDrinkName);
}

/** A label that names one drink, short enough for a search result. */
function plainDrinkName(name: string) {
  return name.length <= 30 && !/[!\u2014]/.test(name) && Boolean(headlineDrink(name))
    && Boolean(namedComparisonDrinkKey(name.replace(/^(?:a )?pint of /i, "")));
}

async function pubSearchDetails(venue: Venue, location: string) {
  const [{ shownPints, publishedPrice, prices, zero, branchMenu }, read] = await Promise.all([
    resolvePublishedPrice(venue), shownPint(venue.id),
  ]);
  const pint = publishedPrice.publishedPint;
  const shown = read.answered ? read.pint : null;
  const day = formatRecordedPriceDay(pint?.observedOn ?? null, true);
  const listed = day ? listedPintShown(pint, read) : null;
  const rows = prices.status === "ready" ? prices.rows.filter(isListedMenuRow) : [];
  const hasPints = shownPints.length > 0 || Boolean(pint) || shown?.estimated === false;
  const labels = branchMenu ? [] : shownPints.map((row) => row.name);
  if (!labels.length && pint?.pintName) labels.push(pintDisplayName(pint.pintName));
  const names = labels.filter(plainDrinkName).slice(0, 2);

  const summary = [venue.menuUrl ? `View the menu for ${location}.` : `${location}.`];
  if (listed) summary.push(`Listed pint ${formatPrice(listed.priceGbp)} on ${day}.`);
  const examples = menuExamples(rows);
  if (examples.length) summary.push(`See prices for ${englishList.format([...names, ...examples])}.`);
  else if (names.length) summary.push(`See pint prices for ${englishList.format(names)}.`);
  else if (hasPints || rows.length) summary.push(hasPints ? "See pint prices." : "See drink prices.");
  if (zero) summary.push(`Alcohol-free options include ${displayDrinkName(zero.name)}.`);

  const actions = [];
  if (venue.openingHours && WEEK_ORDER.some((day) => venue.openingHours?.[day]?.length)) actions.push("check opening hours");
  if (venue.bookingLink) actions.push("book a table");
  if (isPubVenueKind(venue.kind)) actions.push("get walking directions");
  actions.push("compare nearby places on the map", `save this ${venueKindNoun(venue.kind)} to a list`, "share its page");
  const description = summary.join(" ");
  const action = alternatives.format(actions.slice(0, description.length < 75 ? 3 : 2));
  return {
    description: description.length < 105 ? `${description} ${action.charAt(0).toUpperCase()}${action.slice(1)}.` : description,
    listed,
    hasPints,
    hasDrinks: rows.length > 0,
  };
}

const basePubPrices = cache(async (pub: UkBasePub) => {
  const [prices, sent] = await Promise.all([
    isIrelandBaseId(pub.id) ? iePriceBundleRowsFor(pub.id) : ukPriceBundleRowsFor(pub.id),
    sentPrices(pub.id),
  ]);
  return { ...prices, rows: withPubSentRows(pub, prices.rows, sent) };
});
const basePint = cache(shownBasePint);

async function searchPage(id: string) {
  return (await searchPubPages().catch((error) => {
    log("error", "search_pub_pages.unread", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }))?.get(id);
}

async function basePubSearchDetails(pub: UkBasePub, page: SearchPubPage) {
  const area = page.borough ?? page.town;
  const postcode = mapSearchPostcode(pub.address);
  const { pint, choices } = page;
  if (!pint) return {
    title: `${pub.name}, ${area}${page.sharedName ? ` ${postcode}` : ""} | Drink prices`,
    description: `See prices for ${choices} at ${pub.name} in ${area}, London${postcode ? ` ${postcode}` : ""}. Find the pub and nearby stops on the map.`,
  };
  const [{ rows }, read] = await Promise.all([basePubPrices(pub), basePint(pub)]);
  const pints = rows.filter((row) => row.standing === "listed" && isBeerPintBundleRow(row));
  const beers = [...new Set(pints.map((row) => pintDisplayName(row.drinkLabel ?? "")).filter(plainDrinkName))].slice(0, 2);
  const drinks = [...beers, ...menuExamples(rows)];
  const shown = listedPintShown(pint, read);
  const listed = shown
    ? ` Listed pint ${formatPrice(pint.priceGbp, pub.currency ?? "GBP")} on ${formatRecordedPriceDay(pint.observedOn, true)}.` : "";
  return {
    title: shown ? pricedTitle({ name: pub.name, area, postcode, priceGbp: shown.priceGbp })
      : `${pub.name}, ${area} ${postcode} | Pint & drink prices`,
    description: `${searchLocation(basePubVenue(pub, page), area, postcode)}.${listed} See ${
      drinks.length ? `prices for ${englishList.format(drinks)}` : "drink prices"}.`,
  };
}

function requestsPintCard(query: Awaited<PageProps["searchParams"]>, id: string) {
  const card = query?.[PINT_SHARE_CARD_PARAM];
  return !!pintShareCardVenue(typeof card === "string" ? card : null, id);
}

/** The share picture of a pub with no photo: its name, area and listed pint. */
function pintCardImage({ id, name }: { id: string; name: string }) {
  return { url: pintShareCardImageUrl(id), width: 1200, height: 630, alt: name };
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const closure = confirmedPubClosure(id);
  if (closure) {
    return {
      title: closure.name,
      description: `${closure.name} is ${closure.label.toLowerCase()}.`,
      alternates: { canonical: `/pubs/${encodeURIComponent(id)}` },
      robots: { index: false, follow: true },
    };
  }
  const read = await lookupPubPage(id);
  if (read.status === "menu") return placeMenuMetadata(read.place);
  if (read.status === "base") {
    const canonical = `/pubs/${encodeURIComponent(read.pub.id)}`;
    if (read.pub.kind === "club") return clubMetadata(read.pub, canonical);
    const page = id === read.pub.id ? await searchPage(id) : undefined;
    if (page) {
      const { title, description } = await basePubSearchDetails(read.pub, page);
      return {
        title, description,
        alternates: { canonical },
        openGraph: { title, description, type: "website", url: canonical, images: [pintCardImage(read.pub)] },
        twitter: { card: "summary_large_image", title, description },
      };
    }
    const { name: title } = read.pub;
    const images = [pintCardImage(read.pub)];
    return {
      title,
      alternates: { canonical },
      openGraph: { title, type: "website", url: canonical, images },
      twitter: { card: "summary_large_image", title, images },
      robots: { index: false, follow: true },
    };
  }
  if (read.status === "missing") {
    const bar = await brunchBarAfterMiss(id);
    if (bar) return {
      title: `${bar.name} brunch menu`, alternates: { canonical: `/pubs/${bar.id}` },
      robots: { index: false, follow: true },
    };
  }
  if (read.status !== "found") {
    return {
      title: read.status === "unavailable" ? "Pub" : "Pub not found",
      robots: { index: false, follow: false },
    };
  }
  const { venue } = read;
  const canonical = `/pubs/${encodeURIComponent(venue.id)}`;
  if (requestsPintCard(await searchParams, venue.id)) {
    return { ...pintShareMetadata(venue.id, venue), alternates: { canonical } };
  }
  const area = venueAreaLabel(venue);
  const postcode = mapSearchPostcode(venue.address);
  const [newArea, newPostcode] = [area, postcode].map(part => part && !venue.name.toLowerCase().includes(part.toLowerCase()) ? part : undefined);
  const location = [newArea, newPostcode].filter(Boolean).join(" ");
  const { description: summary, listed, hasPints, hasDrinks } = await pubSearchDetails(venue, searchLocation(venue, area, postcode));
  const branch = location ? `${venue.name}, ${location}` : venue.name;
  const menuTitle = hasPints ? "Menu & pint prices" : "Menu";
  const listing = !postcode && !venue.menuUrl && !hasPints && isPubVenueKind(venue.kind)
    ? await getListedBuilding(venue.id)
    : null;
  const description = listing ? `${summary} ${listing.fact}` : summary;
  const fallback = listing ? `Grade ${listing.grade} listed` : `${venueKindLabel(venue.kind)} on the map`;
  const subject = venue.menuUrl ? menuTitle : hasPints ? "Pint prices" : hasDrinks ? "Drink prices" : fallback;
  const cardTitle = `${venue.name} · ${BRAND_NAME}`;
  const images = [venue.imageUrl ? { url: venue.imageUrl, alt: venue.name } : pintCardImage(venue)];
  return {
    title: listed ? pricedTitle({
      name: venue.name, area: newArea, postcode: newPostcode, priceGbp: listed.priceGbp, before: venue.menuUrl ? "Menu & " : "",
    }) : `${branch} | ${subject}`,
    description,
    alternates: { canonical },
    openGraph: { title: cardTitle, description, type: "website", url: canonical, images },
    twitter: { card: "summary_large_image", title: cardTitle, description, images },
  };
}

/** The sourced description. The curated note already leads "The pub's story" in the price record, so it is never repeated here. */
function venueStory(venue: { curation: { heritageNote?: string }; description?: string; storySourceUrl?: string }) {
  const curated = venue.curation.heritageNote?.trim() ?? "";
  const sourced = venue.storySourceUrl ? presentableVenueDescription({ description: venue.description ?? "", storySourceUrl: venue.storySourceUrl }) ?? "" : "";
  return sourced && sourced !== curated ? { text: sourced, source: venue.storySourceUrl } : { text: "", source: undefined };
}

export default async function PubPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const closure = confirmedPubClosure(id);
  if (closure) {
    return (
      <main id="main" className="pubPage">
        <SiteNav active="pubs" />
        <div className="pubPage__inner">
          <h1>{closure.name}</h1>
          <section className="pubPage__section">
            <p>{closure.label}</p>
          </section>
          <div className="pubPage__actions"><Link className="pubPage__action" href="/map" prefetch={false}>Find another pub on the map</Link></div>
        </div>
      </main>
    );
  }
  // A read we could not run is answered before the not-found card, or the
  // card would claim a pub is missing when we simply could not look.
  const read = await lookupPubPage(id);
  if (read.status === "menu") return <PlaceMenuPage place={read.place} />;
  if (read.status === "unavailable") {
    return (
      <main id="main" className="pubPage pubPage--empty">
        <SiteNav active="pubs" />
        <div className="pubPage__inner pubPage__unavailable">
          <VenueReadUnavailable
            eyebrow="Pubs"
            href={`/pubs/${encodeURIComponent(id)}`}
            classNames={{ eyebrow: "pubPage__eyebrow", title: "pubPage__emptyTitle", body: "pubPage__note", action: "pubPage__action" }}
          />
        </div>
      </main>
    );
  }
  if (read.status === "base") {
    redirectMergedVenueId("/pubs", id, read.pub.id);
    if (read.pub.kind === "club") return renderClub(read.pub);
    const prices = await basePubPrices(read.pub);
    return renderBasePub(read.pub, prices, await searchPage(read.pub.id));
  }
  if (read.status === "missing") {
    const bar = await brunchBarAfterMiss(id);
    if (bar) {
      redirectMergedVenueId("/pubs", id, bar.id);
      return <BrunchPage bar={bar} />;
    }
  }
  if (read.status !== "found") notFound();
  const { venue } = read;
  const query = await searchParams;
  redirectLegacyVenuePage(venue.id, query);
  redirectMergedVenueId("/pubs", id, venue.id);
  return renderPub(venue);
}

function MoreActions({ venue }: { venue: Venue }) {
  const pageUrl = `/pubs/${encodeURIComponent(venue.id)}`;
  const shortlistArea = shortlistAreaForVenue(venue);
  const actions = (
    <div className="pubPage__actions pubPage__actions--details">
      <SaveToListControl key={venue.id} venueId={venue.id} venueName={venue.name} venueKind={venue.kind} compact />
      <RankThisPub venueId={venue.id} venueName={venue.name} returnTo={pageUrl} />
      {shortlistArea ? (
        <PendingLink className="pubPage__action" href={`/plan?shortlist&pub=${encodeURIComponent(venue.id)}&area=${shortlistArea.slug}`}>
          Vote with mates
        </PendingLink>
      ) : null}
      {venue.website ? (
        <a className="pubPage__action" href={venue.website} target="_blank" rel="noopener noreferrer">Website</a>
      ) : null}
      <LedgerReadAloud intro={[`The Ledger for ${venue.name}, ${venueAreaLabel(venue)}.`, venue.curation.heritageNote ?? ""]} />
      <ShareWithFamilyButton venueName={venue.name} url={`${pageUrl}#ledger`} label="Share this ledger" />
    </div>
  );
  return isPubVenueKind(venue.kind) ? <LinkedDetails className="pubPage__group" summary="More actions">{actions}</LinkedDetails> : actions;
}

function OwnerDoor({ venue }: { venue: Venue }) {
  return isBusinessVenueKind(venue.kind) ? <OperatorRailPanel venueId={venue.id} venueName={venue.name} venueNoun={venueKindNoun(venue.kind)} /> : null;
}

async function renderPub(venue: Venue) {
  const shown = shownPint(venue.id);
  const nearby = nearbyPubs(venue);
  const priced = pricedNearbyPubs(venue, nearby);
  const guides = pubGuides(venue);
  const [listed, record, nearest, finished, finishedNearby, guide] = await Promise.all([
    getListedBuilding(venue.id), resolvePublishedPrice(venue), nearby, readForRobot(shown), readForRobot(priced), pubGuide(venue, guides.borough),
  ]);
  const status = venueAmenityStatus(venue);
  const amenities = AMENITIES.filter(({ key }) =>
    status[key] === "known-true" || (key === "nonAlcoholic" && record.zero),
  );
  const { priceVenue, bundle, publishedPrice, prices, shownPints } = record;
  const priceLink = pubPriceLink(prices, shownPints.length > 0);
  const { publishedPint: listedPint, publishedLane } = publishedPrice;
  const cheaper = topCheaper(listedPint, nearest, { priced, finished: finishedNearby });
  const band = venue.priceBand === undefined ? null : BANDS[venue.priceBand];
  const hours = venue.openingHours;
  const story = venueStory(venue);
  const priceRecord = <PriceRecordSection venue={priceVenue} bundle={bundle} publishedPrice={publishedPrice} />;
  const isPub = isPubVenueKind(venue.kind);
  const isPubOrBar = isPub || venue.kind === "bar";
  const mapHref = venueMapUrl(venue.id);
  const planHref = pubPlanHref(venue);

  const directions = venueDirectionsUrl({ lat: venue.latitude, lng: venue.longitude }, null, { mode: "walking" });
  return (
    <LedgerLiveProvider venueId={venue.id}><PubVisitProvider venueId={isPub ? venue.id : null} venueName={venue.name}><main id="main" className="pubPage">
      <SiteNav active="pubs" />
      {isPubOrBar ? <JsonLd data={venueJsonLd(venue, listed, listedPintShown(listedPint, finished))} /> : null}
      <PubMapClickScript />
      <WarmMapWhenIdle href={mapHref} />
      <BookingClickAnalytics venueId={venue.id} />
      <div className={planHref ? "pubPage__inner pubPage__inner--venue pubVisit" : "pubPage__inner pubPage__inner--venue"}>
        <PubVisit
          venue={venue} mapHref={mapHref} planHref={planHref}
          dogPolicy={isPubOrBar && <DogPolicy venue={venue} />}
          price={
            <PubPint venueId={venue.id} shown={shown} finished={finished} stored={storedPint(listedPint, publishedLane?.lane === "estimate"
                ? priceStandingFor({ estimate: publishedLane.estimate }).priceGbp : null)} />
          }
        >
          {isPub && <PubPageActions key={venue.id} pub={{
            id: venue.id, name: venue.name, latitude: venue.latitude, longitude: venue.longitude,
            priceGbp: listedPint?.priceGbp ?? null,
          }} compact={!!planHref} listsCheaper={nearest.length > 0} sendsMessages logHref={venuePriceContributionUrl(venue.id)} shownPriceGbp={observedPint(shown, listedPint?.priceGbp ?? null)} />}
          {[isPub, priceLink, venue.menuUrl, band, listed, !planHref && venue.address].some(Boolean) ? (
            <ul className="pubPage__facts" aria-label="At a glance">
              {priceLink ? <li>{priceLink}</li> : null}
              {venue.menuUrl ? (
                <li>
                  <a data-pub-action="menu" href={venue.menuUrl} target="_blank" rel="noopener noreferrer">Pub menu</a>
                </li>
              ) : null}
              {band ? <li>{priceBandLabel(band)} for the area</li> : null}
              {listed ? (
                <li>
                  <a href={listed.url} target="_blank" rel="noopener noreferrer">Grade {listed.grade} listed</a>
                </li>
              ) : null}
              {isPub ? (
                <li><a data-pub-action="directions" href={directions} target="_blank" rel="noopener noreferrer">Directions</a></li>
              ) : null}
              {!planHref && venue.address ? <li>{venue.address}</li> : null}
            </ul>
          ) : null}
        </PubVisit>
        <NextPubs guide={guide} cheaper={cheaper} />
        <div className="pubPage__lead">
          <NearbyPubs nearest={nearest} priced={priced} finished={finishedNearby} station={guides.station} cheaperOnTop={cheaper !== null} />
          <PubWhatsOn venueId={venue.id} />
          <PubDeals venueId={venue.id} />
          {isBusinessVenueKind(venue.kind) ? <PubRewards venueId={venue.id} heading="h2" /> : null}
          {!planHref && <VenueImage
            className="pubPage__hero venueImage--cover"
            sources={[{ url: venue.imageUrl, provenance: "chain" }]}
            alt={`${venue.name}, outside or in`}
            venueName={venue.name}
            venueArea={venueAreaLabel(venue)}
            width={960}
            height={540}
            sizes="(max-width: 700px) 100vw, (max-width: 1023px) 360px, 550px"
            maxWidth={1080}
            priority
          />}

          <PubPageSaveReturn venueId={venue.id} kind={venue.kind}>
            {venue.bookingLink ? (
              <div className="pubPage__actions">
                <a className="pubPage__action" href={venue.bookingLink} target="_blank" rel="noopener noreferrer" data-booking-link="true" data-tier="direct" data-venue-id={venue.id}>
                  Book a table
                </a>
              </div>
            ) : null}
            <MoreActions venue={venue} />
          </PubPageSaveReturn>
        </div>

        <div className="pubPage__rest">
          <PubPriceSections venueId={venue.id} venueName={venue.name} record={record} />
          <PubMenuHistory id={venue.id} />
          <LastOrdersBellSlot venueId={venue.id} venueName={venue.name} lat={venue.latitude} lng={venue.longitude} />
          {priceRecord}

          {hours ? (
            <section className="pubPage__section" aria-labelledby="pub-hours-title">
              <h2 id="pub-hours-title">Opening hours</h2>
              <dl className="pubPage__hours">
                {WEEK_ORDER.map((day) => (
                  <div key={day}>
                    <dt>{DAYS[day]}</dt>
                    <dd>{hoursLine(hours[day])}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          {amenities.length > 0 ? (
            <section className="pubPage__section" aria-labelledby="pub-here-title">
              <h2 id="pub-here-title">What&rsquo;s here</h2>
              <ul className="pubPage__chips">
                {amenities.map(({ key, label }) => (
                  <li key={key}>{key === "nonAlcoholic" && record.zero ? `Alcohol-free option · ${record.zero.name}` : label}</li>
                ))}
              </ul>
            </section>
          ) : null}

          <PubLotReviews venueId={venue.id} venueName={venue.name} />
          <PubSocialPosts venueId={venue.id} />

          {story.text || listed ? (
            <section className="pubPage__section" aria-labelledby="pub-story-title">
              <h2 id="pub-story-title">The story</h2>
              {story.text ? <p className="pubPage__story">{story.text}</p> : null}
              {story.source ? <p className="pubPage__note"><a href={story.source} target="_blank" rel="noreferrer">Story source</a></p> : null}
              {listed ? <p className="pubPage__note">{listed.fact} <DataCreditsLink /></p> : null}
            </section>
          ) : null}

          <AddToThisPub venueId={venue.id} venueName={venue.name}>
            {isPub ? <BoardSection venueId={venue.id} venueName={venue.name} /> : null}
            {isPublicRankablePub(venue) ? <NoiseNote key={venue.id} venueId={venue.id} venueName={venue.name} /> : null}
          </AddToThisPub>
          <OwnerDoor venue={venue} />
        </div>
      </div>
    </main></PubVisitProvider></LedgerLiveProvider>
  );
}
