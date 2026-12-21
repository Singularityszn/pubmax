import { listedZeroDrink } from "@/lib/listedZeroDrink";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { effectiveBeerServing } from "@/lib/beerPintServing";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { PubHappyHour } from "@/components/offers/OfferWindow";
import { publishedOffers } from "@/lib/publishedOffers";
import NearbyPubs, { nearbyPubs } from "./NearbyPubs";

import { displayDrinkName } from "@/components/listing/displayCase";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import { LedgerLiveProvider } from "@/components/ledger/LedgerLive";
import VenueImage from "@/components/media/VenueImage";
import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import PubMapClickScript from "@/components/pubs/PubMapClickScript";
import PubPageActions from "@/components/pubs/PubPageActions";
import PubVisitProvider from "@/components/pubs/PubVisitProvider";
import BookingClickAnalytics from "@/components/pubs/BookingClickAnalytics";
import PubLotReviews from "@/components/pubs/PubLotReviews";
import PubSocialPosts from "@/components/pubs/PubSocialPosts";
import RankThisPub from "@/components/pubs/RankThisPub";
import PubPageSaveReturn from "@/components/savedpubs/PubSaveReturn";
import SaveToListControl from "@/components/savedpubs/SaveToListControl";
import AddRegularNight from "@/components/tonight/AddRegularNight";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import VenueReadUnavailable from "@/components/venue/VenueReadUnavailable";

import LastOrdersBellSlot from "@/components/wild/LastOrdersBellSlot";
import { BRAND_NAME } from "@/lib/brandNaming";
import { categoryLabel, isDrinkCategory } from "@/lib/drinks";
import { CITIES, pointInCityBounds } from "@/lib/cities";
import { searchableLondonMenu } from "@/lib/londonMenuSearch.server";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { planPubReturnPath } from "@/lib/planAccountGate";
import { pubDrinkAnchor } from "@/lib/pubDrinkAnchor.server";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { canonicalOsmId } from "@/lib/harvestFold";
import { readPublishedPubPrice } from "@/lib/publishedPubPrice.server";

import { isLondonVenueId, LONDON_VENUE_ID_PREFIX } from "@/lib/londonVenueShards";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { getListedBuilding } from "@/lib/heritageListings";
import { priceBandLabel, type PriceBand } from "@/lib/priceBand";
import { pintDisplayName, pubPintRows } from "@/lib/pubPintRows";
import { pintShareCardVenue, pintShareMetadata, PINT_SHARE_CARD_PARAM } from "@/lib/pintShare";
import { pubPagePintShare } from "@/lib/pintShare.server";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { ukBaseIdFor, type UkBasePub } from "@/lib/ukBasePubs";
import { lookupCanonicalVenueId } from "@/lib/venueAliases";
import { lookupVenueDetail, type VenueDetailLookupResult } from "@/lib/venueDetailIndex";
import { redirectLegacyVenuePage, redirectMergedVenueId } from "@/lib/venuePermalinkRedirect";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { mapSearchPostcode, mapSearchStreet } from "@/lib/mapSearchIndex";
import { drinkCategoryFromText } from "@/lib/drinkCategoryFromText";
import { isCoffeeLabel } from "@/lib/nearCheapestAnything.server";
import { headlineDrink } from "@/lib/headlineDrink";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";
import { nearestNightAreaForViewport } from "@/lib/nightAreas";
import { isPublicRankablePub, isPubVenueKind, venueKindLabel, venueKindNoun } from "@/lib/venueKindFilters";
import { venueJsonLd } from "./venueJsonLd";
import BarTabSection from "./BarTabSection";
import BoardSection from "./BoardSection";
import PriceRecordSection from "./PriceRecordSection";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { LOG_WHAT_YOU_PAID_LABEL } from "@/lib/venuePlanDoor";
import PubPriceAction from "./PubPriceAction";
import { venueMapUrl, venueShareMapUrl } from "@/lib/venueMapUrl";
import { formatPrice, venueAmenityStatus, type Venue } from "@/lib/venues";
import { confirmedPubClosure } from "@/lib/verifiedClosedPubs";

import "@/components/wild/pubSign.css";
import "./pubPage.css";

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

function hoursLine(windows: Array<{ opens: string; closes: string }> | undefined): string {
  if (windows === undefined) return "Not stated";
  if (windows.length === 0) return "Closed";
  return windows.map((window) => `${window.opens} to ${window.closes}`).join(", ");
}

function PubPlanLink({ venue }: { venue: Venue }) {
  if (!isPublicRankablePub(venue) || isNationalBaseVenueId(venue.id)) return null;
  const href = planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=pub`, {
    acceptedVenueId: venue.id, cityId: cityIdFromVenueId(venue.id) ?? "london",
  }) as Route;
  return (
    <Link<string> className="pubPage__action pubPage__action--visit" data-pub-action="plan" href={href} prefetch={false}>
      Start a crawl
    </Link>
  );
}

function shortlistAreaForVenue(venue: Venue) {
  return !cityIdFromVenueId(venue.id) && !isNationalBaseVenueId(venue.id) && isPublicRankablePub(venue)
    ? nearestNightAreaForViewport("london", [venue.longitude, venue.latitude])
    : null;
}

// Metadata and the visible drink list must use the same read within a request.
const resolvePublishedPrice = cache(async (venue: Venue) => {
  const record = await readPublishedPubPrice(venue);
  const pints = pubPintRows(venue.prices);
  const shownPints = pints.slice(0, SHOWN_PINTS);
  const zero = record.prices.status === "ready" ? listedZeroDrink(record.prices.rows) : null;
  return { ...record, zero, shownPints, more: pints.length - shownPints.length };
});

const lookupPubPage = cache(async (id: string): Promise<VenueDetailLookupResult | { status: "base"; pub: UkBasePub }> => {
  const londonId = isLondonVenueId(id);
  if (!londonId && !isNationalBaseVenueId(id)) return lookupVenueDetail(id);
  if (!canonicalOsmId(id)) return { status: "missing" };
  const baseId = londonId ? ukBaseIdFor(id.slice(LONDON_VENUE_ID_PREFIX.length)) : id;
  const alias = await lookupCanonicalVenueId(baseId);
  if (alias.status === "unavailable") return alias;
  if (!isNationalBaseVenueId(alias.venueId)) return lookupVenueDetail(alias.venueId);

  const read = await lookupUkBasePub(alias.venueId);
  if (read.status !== "ready") return read;
  const { pub } = read;
  if (pub.curatedVenueId) {
    const curated = await lookupVenueDetail(pub.curatedVenueId);
    if (curated.status === "found" || curated.status === "unavailable") return curated;
  }
  return { status: "base", pub };
});

function DrinkPricesSection({ prices, mapLink, hasPriceRecord = false }: {
  mapLink?: { venueName: string; href: Route };
  prices: Awaited<ReturnType<typeof ukPriceBundleRowsFor>>;
  /** The page's Price record says whether the pub has a price, so this section never repeats that it has none. */
  hasPriceRecord?: boolean;
}) {
  const seen = new Set<string>();
  const anchors = new Set<string>();
  const rows = authoritativeBundleRows(prices.rows).flatMap((row) => {
    const name = row.drinkLabel ?? (isDrinkCategory(row.category) ? categoryLabel(row.category) : row.category);
    const size = effectiveBeerServing(row.category, row.servingSize ?? null, row.drinkLabel);
    const serving = size && size.toLowerCase() !== "unknown" && size.toLowerCase() !== name.trim().toLowerCase() ? size : null;
    const price = formatPrice(row.priceGbp);
    const key = JSON.stringify([name, serving?.toLowerCase(), price]);
    if (seen.has(key)) return [];
    seen.add(key);
    const anchor = pubDrinkAnchor(name, serving, price);
    const id = anchors.has(anchor) ? undefined : anchor;
    anchors.add(anchor);
    return [{ id, name, serving, price }];
  });
  if (prices.status !== "unavailable" && rows.length === 0 && hasPriceRecord) return null;
  return (
    <section className="pubPage__section pubPage__drinks" aria-labelledby="pub-drinks-title">
      <h2 id="pub-drinks-title">Drink prices</h2>
      {rows.length > 0 && mapLink && (
        <Link<string> className="pubPage__action pubPage__drinkMap" data-pub-action="map" href={mapLink.href} prefetch={false}>
          See {mapLink.venueName} on the map
        </Link>
      )}
      {prices.status === "unavailable" ? (
        <p role="status">The price record did not answer just now.</p>
      ) : rows.length === 0 ? (
        <p>No drink prices here yet.</p>
      ) : (
        <ul className="pubPage__pints">
          {rows.map(({ id, name, serving, price }, index) => (
            <li key={index} id={id}>
              <div>
                <span>{name}</span>
                {serving ? <p>{serving}</p> : null}
              </div>
              <PriceBadge>{price}</PriceBadge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PubPriceSections({ venueId, record }: {
  venueId: string;
  record: Awaited<ReturnType<typeof resolvePublishedPrice>>;
}) {
  const { prices, shownPints, more } = record;
  return (
    <>
      <DrinkPricesSection prices={prices} hasPriceRecord />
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

function formatRecordedPriceDay(day: string | null, full = false): string | null {
  if (!day) return null;
  const date = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  if (full) return formatObservedDate(date);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString("en-GB", {
    timeZone: "Europe/London", day: "numeric", month: "short", year,
  });
}

function pubPriceLink(prices: Awaited<ReturnType<typeof ukPriceBundleRowsFor>>, hasPints = false) {
  if (prices.status === "ready" && authoritativeBundleRows(prices.rows).length > 0) {
    return <a href="#pub-drinks-title">Drink prices</a>;
  }
  return hasPints ? <a href="#pub-pints-title">Pint prices</a> : null;
}

function PubDeals({ venueId }: { venueId: string }) {
  if (!publishedOffers.some((offer) => offer.venueId === venueId)) return null;
  return <Suspense fallback={null}><PubHappyHour venueId={venueId} /></Suspense>;
}

function PubPintHeading({ venueId, priceGbp, pintName, observedOn }: {
  venueId: string;
  priceGbp: number;
  pintName?: string | null;
  observedOn: string | null;
}) {
  const day = formatRecordedPriceDay(observedOn);
  return (
    <div className="pubPage__price">
      <PintPriceBadge size="display" priceGbp={priceGbp} venueId={venueId} />
      <p className="pubPage__priceLabel">
        <span>Pint price</span>
        {pintName ? <strong>{pintDisplayName(pintName)}</strong> : null}
        {day ? <time dateTime={observedOn ?? undefined} data-price-day="">{day}</time> : null}
      </p>
    </div>
  );
}

function BasePubPage({ pub, prices }: {
  pub: UkBasePub;
  prices: Awaited<ReturnType<typeof ukPriceBundleRowsFor>>;
}) {
  const zero = prices.status === "ready" ? listedZeroDrink(prices.rows) : null;
  const priceLink = pubPriceLink(prices);
  const pint = pub.kind === "pub" && !pub.unnamed ? pub.listedPint : null;
  const priceGbp = pint ? pint[0] / 100 : null;
  const mapHref = venueShareMapUrl(pub.id, formatSelectionHint(pub.lat, pub.lng));
  return (
    <main id="main" className="pubPage">
      <SiteNav active="pubs" />
      <PubMapClickScript />
      <BookingClickAnalytics />
      <div className="pubPage__inner">
        <Screen
          as="section"
          title={pub.name}
          titleId="pub-title"
          answer={<div className="pubPage__answer">
            {pint && priceGbp !== null && <PubPintHeading venueId={pub.id} priceGbp={priceGbp} observedOn={pint[1]} />}
            {pub.kind === "pub" && !pub.unnamed && (
              <PubVisitProvider venueId={pub.id}>
                <PubPageActions key={pub.id} pub={{
                  id: pub.id, name: pub.name, latitude: pub.lat, longitude: pub.lng, priceGbp,
                }} />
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
        {zero && <p className="pubPage__note">Alcohol-free option · {zero.name}</p>}
        <PubDeals venueId={pub.id} />
        <DrinkPricesSection prices={prices} mapLink={{ venueName: pub.name, href: mapHref }} hasPriceRecord={!!pint} />
        {!pub.unnamed ? (
          <VenueImage className="pubPage__hero venueImage--cover" sources={[]} alt="" venueName={pub.name} />
        ) : null}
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

async function pubSearchDetails(venue: Venue, location: string) {
  const { shownPints, publishedPrice, prices, zero } = await resolvePublishedPrice(venue);
  const pint = publishedPrice.publishedPint;
  const day = formatRecordedPriceDay(pint?.observedOn ?? null, true);
  const rows = prices.status === "ready" ? authoritativeBundleRows(prices.rows) : [];
  const hasPints = shownPints.length > 0 || Boolean(pint);
  const labels = shownPints.map((row) => row.name);
  if (!labels.length && pint?.pintName) labels.push(pintDisplayName(pint.pintName));
  const names = labels.filter((name) =>
    name.length <= 30 && !/[!\u2014]/.test(name) && headlineDrink(name)
    && namedComparisonDrinkKey(name.replace(/^(?:a )?pint of /i, "")),
  ).slice(0, 2);

  const summary = [`${location}.`];
  if (pint && day) summary.push(`Listed pint ${formatPrice(pint.priceGbp)} on ${day}.`);
  const examples = menuExamples(rows);
  if (examples.length) summary.push(`See prices for ${englishList.format([...names, ...examples])}.`);
  else if (names.length) summary.push(`See pint prices for ${englishList.format(names)}.`);
  else if (hasPints || rows.length) summary.push(hasPints ? "See pint prices." : "See drink prices.");
  if (zero) summary.push(`Alcohol-free options include ${displayDrinkName(zero.name)}.`);

  const actions = [];
  if (venue.menuUrl) actions.push("read the menu");
  if (venue.openingHours && WEEK_ORDER.some((day) => venue.openingHours?.[day]?.length)) actions.push("check opening hours");
  if (venue.bookingLink) actions.push("book a table");
  if (isPubVenueKind(venue.kind)) actions.push("get walking directions");
  actions.push("compare nearby places on the map", `save this ${venueKindNoun(venue.kind)} to a list`, "share its page");
  const description = summary.join(" ");
  const action = alternatives.format(actions.slice(0, description.length < 75 ? 3 : 2));
  return {
    description: description.length < 105 ? `${description} ${action.charAt(0).toUpperCase()}${action.slice(1)}.` : description,
    hasPints,
    hasDrinks: rows.length > 0,
  };
}

const basePubPrices = cache(ukPriceBundleRowsFor);

function requestsPintCard(query: Awaited<PageProps["searchParams"]>, id: string) {
  const card = query?.[PINT_SHARE_CARD_PARAM];
  return !!pintShareCardVenue(typeof card === "string" ? card : null, id);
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
  if (read.status === "base") {
    const canonical = `/pubs/${encodeURIComponent(read.pub.id)}`;
    const menu = id === read.pub.id && !read.pub.unnamed && pointInCityBounds(read.pub.lat, read.pub.lng, CITIES.london)
      ? await searchableLondonMenu(id, (await basePubPrices(id)).rows).catch(() => null) : null;
    if (menu) {
      const { title, description } = menu;
      return {
        title, description,
        alternates: { canonical },
        openGraph: { title, description, type: "website", url: canonical },
        twitter: { card: "summary", title, description },
      };
    }
    return {
      title: read.pub.name,
      alternates: { canonical },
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
  const location = [area, postcode].filter(part => part && !venue.name.toLowerCase().includes(part.toLowerCase())).join(" ");
  const { description: summary, hasPints, hasDrinks } = await pubSearchDetails(venue, searchLocation(venue, area, postcode));
  const branch = location ? `${venue.name}, ${location}` : venue.name;
  const menuTitle = hasPints ? "Menu & pint prices" : "Menu";
  const listing = !postcode && !venue.menuUrl && !hasPints && isPubVenueKind(venue.kind)
    ? await getListedBuilding(venue.id)
    : null;
  const description = listing ? `${summary} ${listing.fact}` : summary;
  const fallback = listing ? `Grade ${listing.grade} listed` : `${venueKindLabel(venue.kind)} on the map`;
  const subject = venue.menuUrl ? menuTitle : hasPints ? "Pint prices" : hasDrinks ? "Drink prices" : fallback;
  const cardTitle = `${venue.name} · ${BRAND_NAME}`;
  const images = venue.imageUrl ? [{ url: venue.imageUrl, alt: venue.name }] : [];
  return {
    title: `${branch} | ${subject}`,
    description,
    alternates: { canonical },
    openGraph: { title: cardTitle, description, type: "website", url: canonical, images },
    twitter: { card: images.length ? "summary_large_image" : "summary", title: cardTitle, description, images },
  };
}

/** The sourced description. The curated note already leads "The pub's story" in the price record, so it is never repeated here. */
function venueStory(venue: { curation: { heritageNote?: string }; description?: string; storySourceUrl?: string }) {
  const curated = venue.curation.heritageNote?.trim() ?? "";
  const sourced = venue.storySourceUrl ? venue.description?.trim() ?? "" : "";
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
    const prices = await basePubPrices(read.pub.id);
    return <BasePubPage pub={read.pub} prices={prices} />;
  }
  if (read.status !== "found") notFound();
  const { venue } = read;
  const query = await searchParams;
  redirectLegacyVenuePage(venue.id, query);
  redirectMergedVenueId("/pubs", id, venue.id);
  return renderPub(venue, requestsPintCard(query, venue.id));
}

async function renderPub(venue: Venue, pintCard: boolean) {
  const pageUrl = `/pubs/${encodeURIComponent(venue.id)}`;
  const [listed, record, nearby] = await Promise.all([
    getListedBuilding(venue.id), resolvePublishedPrice(venue), nearbyPubs(venue),
  ]);
  const shortlistArea = shortlistAreaForVenue(venue);
  const status = venueAmenityStatus(venue);
  const amenities = AMENITIES.filter(({ key }) =>
    status[key] === "known-true" || (key === "nonAlcoholic" && record.zero),
  );
  const { priceVenue, bundle, publishedPrice, prices, shownPints } = record;
  const priceLink = pubPriceLink(prices, shownPints.length > 0);
  const listedPint = publishedPrice.publishedPint;
  const sharedPint = pintCard ? await pubPagePintShare(venue, record) : null;
  const band = venue.priceBand === undefined ? null : BANDS[venue.priceBand];
  const hours = venue.openingHours;
  const story = venueStory(venue);
  const priceRecord = <PriceRecordSection venue={priceVenue} bundle={bundle} publishedPrice={publishedPrice} />;
  const barTab = <BarTabSection venueId={venue.id} venueName={venue.name} />;
  const isPub = isPubVenueKind(venue.kind);
  const mapHref = venueMapUrl(venue.id);

  const logHref = `${mapHref}&log=1` as Route;
  const directions = venueDirectionsUrl({ lat: venue.latitude, lng: venue.longitude }, null, { mode: "walking" });

  return (
    <LedgerLiveProvider venueId={venue.id}><PubVisitProvider venueId={isPub ? venue.id : null}><main id="main" className="pubPage">
      <SiteNav active="pubs" />
      {isPubVenueKind(venue.kind) || venue.kind === "bar" ? <JsonLd data={venueJsonLd(venue, listed)} /> : null}
      <PubMapClickScript />
      <BookingClickAnalytics />
      <div className="pubPage__inner pubPage__inner--venue">
        <Screen
          as="section"
          kicker={venueAreaLabel(venue)}
          title={venue.name}
          titleId="pub-title"
          answer={
            <div className="pubPage__answer">
              {sharedPint && sharedPint.priceGbp !== listedPint?.priceGbp ? (
                <div className="pubPage__price">
                  <PintPriceBadge size="display" priceGbp={sharedPint.priceGbp} venueId={venue.id} />
                  <p className="pubPage__priceLabel">Shared pint</p>
                </div>
              ) : null}
              {listedPint && <PubPintHeading venueId={venue.id} {...listedPint} />}
              {isPub && <PubPageActions key={venue.id} pub={{
                id: venue.id, name: venue.name, latitude: venue.latitude, longitude: venue.longitude,
                priceGbp: listedPint?.priceGbp ?? null,
              }} />}
              {priceLink || venue.menuUrl || band || listed || venue.address ? (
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
                  {venue.address ? <li>{venue.address}</li> : null}
                </ul>
              ) : null}
            </div>
          }
        />
        <nav className="pubPage__visit" aria-label="Visit this pub">
          <div className="pubPage__map" data-primary-action="">
            <Button asChild size="large">
              <Link<string> data-pub-action="map" href={mapHref} prefetch={false}>
                <span className="pubPage__mapDefault">Open on the map</span>
                <span className="pubPage__mapNamed">See {venue.name} on the map</span>
              </Link>
            </Button>
          </div>
          <PubPlanLink venue={venue} />
        </nav>
        <PubDeals venueId={venue.id} />
        <VenueImage
          className="pubPage__hero venueImage--cover"
          sources={[{ url: venue.imageUrl, provenance: "chain" }]}
          alt={`${venue.name}, outside or in`}
          venueName={venue.name}
          venueArea={venueAreaLabel(venue)}
          width={960}
          height={540}
          sizes="(max-width: 700px) 100vw, 360px"
          priority
        />

        <PubPageSaveReturn venueId={venue.id} kind={venue.kind}>
          <div className="pubPage__actions pubPage__actions--details">
            {isPub ? (
              <a className="pubPage__action pubPage__action--visit" data-pub-action="directions" href={directions} target="_blank" rel="noopener noreferrer">Directions</a>
            ) : null}
            {venue.bookingLink ? (
              <a className="pubPage__action pubPage__action--visit" href={venue.bookingLink} target="_blank" rel="noopener noreferrer" data-booking-link="true" data-tier="direct" data-venue-id={venue.id}>
                Book a table
              </a>
            ) : null}
            {isPub ? (
              <PubPriceAction secondary>
                <Link<string> className="pubPage__action pubPage__action--visit" href={logHref} prefetch={false}>
                  {LOG_WHAT_YOU_PAID_LABEL}
                </Link>
              </PubPriceAction>
            ) : null}
            <RankThisPub venueId={venue.id} venueName={venue.name} returnTo={pageUrl} />
            {shortlistArea ? (
              <Link className="pubPage__action" href={`/plan?shortlist&pub=${encodeURIComponent(venue.id)}&area=${shortlistArea.slug}`} prefetch={false} aria-label="Shortlist this pub">
                Shortlist
              </Link>
            ) : null}
            {venue.website ? (
              <a className="pubPage__action" href={venue.website} target="_blank" rel="noopener noreferrer">Website</a>
            ) : null}
            <SaveToListControl key={venue.id} venueId={venue.id} venueName={venue.name} venueKind={venue.kind} compact />
          </div>
        </PubPageSaveReturn>

        <NearbyPubs pubs={nearby} />
        <PubPriceSections venueId={venue.id} record={record} />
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

        {barTab}
        {isPubVenueKind(venue.kind) ? <BoardSection venueId={venue.id} venueName={venue.name} /> : null}
        <section className="pubPage__section" aria-label="Regular nights">
          <AddRegularNight where="pub" venueId={venue.id} venueName={venue.name} />
        </section>
      </div>
    </main></PubVisitProvider></LedgerLiveProvider>
  );
}
