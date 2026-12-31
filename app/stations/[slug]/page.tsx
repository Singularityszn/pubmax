import { stationDisplayName } from "@/lib/stationSearch";
import { median } from "@/lib/zones";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { cache } from "react";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import JsonLd from "@/components/seo/JsonLd";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { nextPricedStations, pintsFurtherOut, stationListedPints, stationPintAnswer } from "@/lib/stationListedPints.server";
import { stationMapPubs } from "@/lib/stationMapPubs.server";
import { getCity } from "@/lib/cities";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";
import { readCityVenueIndex, venueMapUrl } from "@/lib/venueIndex";
import { notFound } from "next/navigation";
import SharePintButton from "@/components/share/SharePintButton";
import { guidePintShare, GUIDE_SHARE_LIMIT } from "@/lib/guidePintShare";
import SiteNav from "@/components/nav/SiteNav";
import { RowList, RowListItem } from "@/components/ui/row-list";

import BoroughScreen from "@/app/borough/BoroughScreen";
import { londonNightStart } from "@/lib/planNightStart.server";
import { formatDistance } from "@/lib/formatDistance";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { FEW_LISTED_PINTS, nearbyStationPlaces, STATION_RADIUS_METRES, stationFromSlug, stations, stationSlug } from "@/lib/stationPages";
import { slugifyBorough } from "@/lib/boroughs";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { landmarks } from "@/lib/landmarks";
import { nearestLandmarksIn } from "@/lib/landmarkVenueProximity";
import { londonBoroughAt } from "@/lib/londonBasePubs.server";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { venuePriceContributionUrl, venueShareMapUrl } from "@/lib/venueMapUrl";
import { formatPrice } from "@/lib/venues";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import PlaceBeerLinks from "@/components/drinks/PlaceBeerLinks";
import { loadDrinkBrandPlaceLandings } from "@/lib/drinkBrandPlaceLanding.server";
import "@/components/listing/listing.css";
import "@/app/borough/[slug]/borough.css";

type Props = { params: Promise<{ slug: string }> };

// Prerendered with no per-request read, like /borough/[slug] (proxy.ts
// CDN_CACHED_DOCUMENT_ROUTES). Without the list, the first reader after a
// deploy waits while the server reads every price.
export const dynamic = "force-static";
export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams(): Array<{ slug: string }> {
  return stations.map(({ name }) => ({ slug: stationSlug(name) }));
}

// Google cuts a title near 60 characters, and the layout adds " | PUBMAXX".
const TITLE_ROOM = 60 - " | PUBMAXX".length;

function pricedTitle(plainTitle: string, priceGbp: number) {
  const title = `${plainTitle} - pints from ${formatPrice(priceGbp)}`;
  return title.length <= TITLE_ROOM ? title : plainTitle;
}

function placeMapHref({ id, lat, lng }: { id: string; lat: number; lng: number }) {
  return isNationalBaseVenueId(id) ? venueShareMapUrl(id, formatSelectionHint(lat, lng)) : venueMapUrl(id);
}

const stationGuide = cache(async (slug: string) => {
  const station = stationFromSlug(slug);
  if (!station) notFound();
  const [details, index, selectable, beers] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(),
    readCityVenueIndex(getCity("london")),
    loadMapSelectableVenueIds(),
    loadDrinkBrandPlaceLandings("station", slug),
  ]);
  const pubs = await stationListedPints(station, details, index);
  const quiet = pubs.length <= FEW_LISTED_PINTS;
  const [mapPubs, further, nextStations] = await Promise.all([
    quiet ? stationMapPubs(station, details, STATION_RADIUS_METRES) : [],
    quiet ? pintsFurtherOut(station, details, index) : [],
    nextPricedStations(station, details, index),
  ]);
  const unpriced = [
    ...Array.from(index?.values() ?? []).filter(({ venue, slimVenue }) => venue.kind === "bar" || !slimVenue.hasRecordedPrice).map(({ venue }) => venue),
    ...mapPubs.filter((pub) => !pub.listedPint && !pub.loggedPint).map((pub) => ({ ...pub, borough: "" })),
  ];
  const openable = selectable && new Set([...selectable, ...mapPubs.map((pub) => pub.id)]);
  const places = nearbyStationPlaces(station, unpriced, openable, pubs, further);
  const first = pubs[0];
  const hasBars = places.some(({ venue }) => venue.kind === "bar");
  const hasPubs = places.some(({ venue }) => venue.kind !== "bar");
  const kind = !first && hasBars ? (hasPubs ? "Pubs and bars" : "Bars") : "Pubs";
  const plainTitle = `${kind} near ${stationDisplayName(station.name)}`;
  const title = first ? `${plainTitle}, cheapest pints first` : plainTitle;
  const { cheapest, stale } = stationPintAnswer(station, first);
  const searchTitle = first?.evidence?.observedAt && !stale ? pricedTitle(plainTitle, first.price) : plainTitle;
  const answer = cheapest
    ? `${cheapest.text}${stale ? " Check this older price at the bar." : ""}`
    : `We have no listed pint prices within 1 km of ${stationDisplayName(station.name)} yet.`;
  const typical = median(pubs.map((row) => row.price));
  const faq = cheapest ? [
    { question: `What is the cheapest pint near ${stationDisplayName(station.name)}?`, answer: cheapest.text },
    {
      question: `How many pubs near ${stationDisplayName(station.name)} list a pint price?`,
      answer: `${pubs.length} ${pubs.length === 1 ? "pub" : "pubs"} within 1 km of ${stationDisplayName(station.name)} ${pubs.length === 1 ? "has" : "have"} a listed pint price on PUBMAXX.`,
    },
    ...(typical === null || pubs.length < 3 ? [] : [{
      question: `How much is a pint near ${stationDisplayName(station.name)}?`,
      answer: `The middle price is ${formatPrice(typical)}, from the cheapest listed pint at each of ${pubs.length} pubs within 1 km.`,
    }]),
  ] : [];
  let mapHref: Route | null = null;
  if (first && "lat" in first.venue) {
    const { id, lat, lng } = first.venue;
    mapHref = `${venueMapUrl(id)}&at=${encodeURIComponent(formatSelectionHint(lat, lng))}` as Route;
  } else if (first && selectable?.has(first.venue.id)) {
    mapHref = venueMapUrl(first.venue.id);
  } else if (!first && places[0]) {
    mapHref = placeMapHref(places[0].venue);
  }
  const borough = londonBoroughAt(station.lat, station.lng);
  return { station, pubs, quiet, places, further, nextStations, borough, beers, title, searchTitle, answer, cheapest, stale, faq, mapHref };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { searchTitle, answer, pubs, places, further, nextStations, borough } = await stationGuide(slug);
  const first = pubs[0];
  const distance = first
    ? ` ${stationDistance(first.distanceMetres)} ${first.street ? "estimated walk" : "in a straight line"}.`
    : "";
  const nearby = places[0];
  const beyond = further[0];
  const next = nextStations[0];
  const alternative = nearby ? `Find ${nearby.venue.name} on the map.`
    : beyond ? `See listed pints further out at ${beyond.venue.name}.`
    : next ? `Compare listed pints near ${next.station.name} station.`
    : borough ? `Explore pub prices across ${borough}.`
    : "Compare pint prices across London.";
  return infoPageMetadata(`/stations/${slug}`, searchTitle, first ? `${answer}${distance}` : `${answer} ${alternative}`);
}

function stationDistance(metres: number) {
  return formatDistance(metres, {
    roundToMetres: 10,
    metres: (value) => `${value} m`,
    kilometres: (value) => `${value.toFixed(1)} km`,
  });
}

export default async function StationPage({ params }: Props) {
  const { slug } = await params;
  const { station, pubs, quiet, places, further, nextStations, borough, beers, title, answer, cheapest, stale, faq, mapHref } = await stationGuide(slug);
  const sights = nearestLandmarksIn([station.lng, station.lat], 3, 1, landmarks);
  const { nightHref, singlePub } = await londonNightStart(pubs.map(({ venue }) => venue.id));
  const placeHeading = !quiet ? "Nearby bars" : pubs.length ? "Also near the station" : "Nearby on the map";
  return <main id="main" className="boroughPage listingShell">
    {pubs.length > 0 && <JsonLd data={pricedLandingJsonLd({
      breadcrumb: [
        { name: "PUBMAXX", path: "/" },
        { name: "London stations", path: "/stations" },
        { name: title, path: `/stations/${slug}` },
      ],
      listName: `Listed pint prices near ${stationDisplayName(station.name)}`,
      rows: pubs.map(({ venue, evidence }, index) => ({
        rank: index + 1,
        venueId: venue.id,
        venueName: venue.name,
        observedAt: evidence?.observedAt,
        ...("latitude" in venue
          ? { latitude: venue.latitude, longitude: venue.longitude, branchAddress: venue.address?.trim() || undefined }
          : { latitude: venue.lat, longitude: venue.lng }),
      })),
      faq,
    })} />}
    <SiteNav active="borough" />
    <BoroughScreen
      kicker={`London · Zone ${station.zone}`}
      title={title}
      titleId="stationHeading"
      share={{ title: `Pubs near ${stationDisplayName(station.name)}`, path: `/stations/${slug}` as Route }}
      lede={cheapest ? <><CheapestAnswerText answer={cheapest} />{stale ? " Check this older price at the bar." : null}</> : answer}
      mapHref={mapHref ?? "/map"}
      mapLabel={!mapHref ? "Open the map" : pubs.length ? "Show this pint on the map" : "Show the closest place"}
      nightHref={nightHref}
      singlePub={singlePub}
    >
      {!quiet && places.length > 0 && <a href="#nearby-bars" className="listingLink">Nearby bars</a>}
      {pubs.length > 0 && <>
        <p>We measure the 1 km radius in a straight line. The walk can be longer.</p>
        <RowList label={`Pubs near ${station.name}`} className="boroughRows listingRead">
          {pubs.map(({ venue, price, distanceMetres, street, evidence }, index) => {
            const share = index < GUIDE_SHARE_LIMIT ? guidePintShare(venue, evidence) : null;
            const section = "lat" in venue ? "pub-drinks-title" : "ledger";
            const distance = stationDistance(distanceMetres);
            const minutes = walkMinutesFromKm(distanceMetres / 1000);
            return <RowListItem key={venue.id} href={`/pubs/${encodeURIComponent(venue.id)}#${section}` as Route} title={venue.name}
              meta={`${distance} ${street ? "estimated walk" : "straight line"} · about ${minutes} min${street ? " on foot" : " (straight-line estimate)"}`}
              detail={evidence ? <>
                <p>{evidence.drinkLabel ?? "Drink not recorded"}{evidence.servingSize ? ` · ${evidence.servingSize}` : ""}</p>
                {share && <SharePintButton share={share} label="Send to mates" />}
              </> : undefined}
              trailing={formatPrice(price)} />;
          })}
        </RowList>
      </>}
      {places.length > 0 && <section className="boroughSection" aria-labelledby="nearby-bars">
        <h2 id="nearby-bars">{placeHeading}</h2>
        <RowList label={placeHeading} className="boroughRows listingRead">
          {places.map(({ venue, distanceMetres }) => <RowListItem key={venue.id} href={placeMapHref(venue)}
            title={venue.name} meta={`${venue.kind === "bar" ? "Bar" : "Pub"} · ${stationDistance(distanceMetres)} straight line`}
            detail={quiet && isPubVenueKind(venue.kind) ? <>
              <p>No listed price yet</p>
              <Link<string> prefetch={false} className="listingLink" href={venuePriceContributionUrl(venue.id)}
                aria-label={`${LOG_PRICE_DOOR_LABEL} at ${venue.name}`}>{LOG_PRICE_DOOR_LABEL}</Link>
            </> : undefined} />)}
        </RowList>
      </section>}
      {further.length > 0 && <section className="boroughSection" aria-labelledby="further-out">
        <h2 id="further-out">Listed pints further out</h2>
        <p>These pubs are more than 1 km from {stationDisplayName(station.name)}.</p>
        <RowList label="Listed pints further out" className="boroughRows listingRead">
          {further.map(({ venue, price, distanceMetres, evidence }) => <RowListItem key={venue.id}
            href={`/pubs/${encodeURIComponent(venue.id)}` as Route} title={venue.name}
            meta={`${stationDistance(distanceMetres)} straight line`}
            detail={<p>{evidence.drinkLabel ?? "Drink not recorded"}{evidence.servingSize ? ` · ${evidence.servingSize}` : ""}</p>}
            trailing={formatPrice(price)} />)}
        </RowList>
      </section>}
      <PlaceBeerLinks landings={beers} />
      {sights.length > 0 && <section className="boroughSection" aria-labelledby="nearby-landmarks">
        <h2 id="nearby-landmarks">Landmarks near {station.name} station</h2>
        <RowList label="Nearby landmarks" className="boroughRows listingRead">
          {sights.map(({ landmark, km }) => <RowListItem key={landmark.id}
            href={`/landmark/${landmark.id}` as Route} title={landmark.name}
            meta={`${stationDistance(Math.round(km * 1000))} straight line`} />)}
        </RowList>
      </section>}
      {nextStations.length > 0 && <section className="boroughSection" aria-labelledby="next-stations">
        <h2 id="next-stations">Stations nearby</h2>
        <RowList label="Stations nearby" className="boroughRows listingRead">
          {nextStations.map(({ station: next, distanceMetres, pubCount }) => <RowListItem key={next.name}
            href={`/stations/${stationSlug(next.name)}` as Route} title={`Pubs near ${stationDisplayName(next.name)}`}
            meta={`${stationDistance(distanceMetres)} straight line · ${pubCount} ${pubCount === 1 ? "pub" : "pubs"} with a listed pint`} />)}
        </RowList>
      </section>}
      <nav className="boroughRoundLinks" aria-label="More London pub guides">
        {borough && <Link<string> prefetch={false} href={`/borough/${slugifyBorough(borough)}` as Route} className="listingLink">Pubs and pints in {borough}</Link>}
        <Link href="/stations" className="listingLink">All stations</Link>
        <Link prefetch={false} href="/borough" className="listingLink">Compare pint prices across London</Link>
        <Link prefetch={false} href="/pint-index" className="listingLink">How much is a pint in London?</Link>
      </nav>
      <p><DataCreditsLink className="listingLink" /></p>
      <p>Station data: Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights [2019].</p>
    </BoroughScreen>
  </main>;
}
