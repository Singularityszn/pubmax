import { cheapestAnswer, checkedTitle } from "@/lib/answerFirst";
import { median } from "@/lib/zones";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { cache } from "react";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import JsonLd from "@/components/seo/JsonLd";
import CheapestAnswerText from "@/components/seo/CheapestAnswerText";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { priceConfidence } from "@/lib/priceConfidence";
import { getCity } from "@/lib/cities";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";
import { readCityVenueIndex, venueMapUrl } from "@/lib/venueIndex";
import { notFound } from "next/navigation";
import SiteNav from "@/components/nav/SiteNav";
import { RowList, RowListItem } from "@/components/ui/row-list";

import BoroughScreen from "@/app/borough/BoroughScreen";
import { londonNightHref } from "@/lib/planNightStart.server";
import { formatDistance } from "@/lib/formatDistance";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { nearbyPricedStation, nearbyStationPlaces, stationFromSlug, stationPintVenues } from "@/lib/stationPages";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { venuePriceContributionUrl } from "@/lib/venueMapUrl";
import { formatPrice } from "@/lib/venues";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import PlaceBeerLinks from "@/components/drinks/PlaceBeerLinks";
import { listDrinkBrandPlaceLandings } from "@/lib/drinkBrandPlaceLanding";
import "@/components/listing/listing.css";
import "@/app/borough/[slug]/borough.css";

type Props = { params: Promise<{ slug: string }> };

const stationGuide = cache(async (slug: string) => {
  const station = stationFromSlug(slug);
  if (!station) notFound();
  const [details, index, selectable] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(),
    readCityVenueIndex(getCity("london")),
    loadMapSelectableVenueIds(),
  ]);
  const venues = stationPintVenues(details, index);
  const pubs = await stationListedPints(station, details, index);
  const places = nearbyStationPlaces(station, Array.from(index?.values() ?? [], ({ venue }) => venue), selectable, pubs);
  const first = pubs[0];
  const hasBars = places.some(({ venue }) => venue.kind === "bar");
  const hasPubs = first || places.some(({ venue }) => venue.kind !== "bar");
  const kind = hasBars ? (hasPubs ? "Pubs and bars" : "Bars") : "Pubs";
  const title = first ? `Pubs near ${station.name} station, cheapest pints first` : `${kind} near ${station.name} station`;
  const evidence = first?.evidence;
  const stale = evidence?.observedAt && priceConfidence({
    priceObservedAt: Date.parse(evidence.observedAt),
  }, Date.now()).state === "stale";
  const cheapest = first
    ? cheapestAnswer(`pint within 1 km of ${station.name} station`, {
      priceGbp: first.price,
      venueName: first.venue.name,
      drink: evidence?.drinkLabel,
      observedAt: evidence?.observedAt,
    })
    : null;
  const answer = cheapest
    ? `${cheapest.text}${stale ? " Check this older price at the bar." : ""}`
    : `We have no listed pint prices within 1 km of ${station.name} station yet.`;
  const typical = median(pubs.map((row) => row.price));
  const faq = cheapest ? [
    { question: `What is the cheapest pint near ${station.name} station?`, answer: cheapest.text },
    {
      question: `How many pubs near ${station.name} station list a pint price?`,
      answer: `${pubs.length} ${pubs.length === 1 ? "pub" : "pubs"} within 1 km of ${station.name} station ${pubs.length === 1 ? "has" : "have"} a listed pint price on PUBMAXX.`,
    },
    ...(typical === null || pubs.length < 3 ? [] : [{
      question: `How much is a pint near ${station.name} station?`,
      answer: `The middle price is ${formatPrice(typical)}, from the cheapest listed pint at each of ${pubs.length} pubs within 1 km.`,
    }]),
  ] : [];
  const alternative = !first && !places.length ? nearbyPricedStation(station, venues) : null;
  const target = first?.venue ?? places[0]?.venue;
  let mapHref: Route | null = null;
  if (first && "lat" in first.venue) {
    const { id, lat, lng } = first.venue;
    mapHref = `${venueMapUrl(id)}&at=${encodeURIComponent(formatSelectionHint(lat, lng))}` as Route;
  } else if (target && selectable?.has(target.id)) {
    mapHref = venueMapUrl(target.id);
  }
  const beers = listDrinkBrandPlaceLandings("station", details, slug);
  return { station, pubs, places, beers, title, answer, cheapest, stale, faq, mapHref, alternative };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { title, answer, pubs, places } = await stationGuide(slug);
  const first = pubs[0];
  const distance = first
    ? ` ${stationDistance(first.distanceMetres)} ${first.street ? "estimated walk" : "in a straight line"}.`
    : "";
  return infoPageMetadata(
    `/stations/${slug}`,
    checkedTitle(title, pubs.map((row) => row.evidence?.observedAt)),
    !first && places[0] ? `${answer} Find ${places[0].venue.name} on the map.` : `${answer}${distance}`,
  );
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
  const { station, pubs, places, beers, title, answer, cheapest, stale, faq, mapHref, alternative } = await stationGuide(slug);
  const nightHref = await londonNightHref(pubs.map(({ venue }) => venue.id));
  const placeHeading = pubs.length ? "Nearby bars" : "Nearby on the map";
  return <main id="main" className="boroughPage listingShell">
    {pubs.length > 0 && <JsonLd data={pricedLandingJsonLd({
      breadcrumb: [
        { name: "PUBMAXX", path: "/" },
        { name: "London stations", path: "/stations" },
        { name: title, path: `/stations/${slug}` },
      ],
      listName: `Listed pint prices near ${station.name} station`,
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
      lede={cheapest ? <><CheapestAnswerText answer={cheapest} />{stale ? " Check this older price at the bar." : null}</> : answer}
      mapHref={mapHref ?? "/map"}
      mapLabel={!mapHref ? "Open the map" : pubs.length ? "Show this pint on the map" : "Show the closest place"}
      nightHref={nightHref}
    >
      {pubs.length > 0 && places.length > 0 && <a href="#nearby-bars" className="listingLink">Nearby bars</a>}
      {pubs.length > 0 && <>
        <p>We measure the 1 km radius in a straight line. The walk can be longer.</p>
        <RowList label={`Pubs near ${station.name}`} className="boroughRows listingRead">
          {pubs.map(({ venue, price, distanceMetres, street, evidence }) => {
            const section = "lat" in venue ? "pub-drinks-title" : "ledger";
            const distance = stationDistance(distanceMetres);
            const minutes = walkMinutesFromKm(distanceMetres / 1000);
            return <RowListItem key={venue.id} href={`/pubs/${encodeURIComponent(venue.id)}#${section}` as Route} title={venue.name}
              meta={`${distance} ${street ? "estimated walk" : "straight line"} · about ${minutes} min${street ? " on foot" : " (straight-line estimate)"}`}
              detail={evidence ? <><p>{evidence.drinkLabel ?? "Drink not recorded"}{evidence.servingSize ? ` · ${evidence.servingSize}` : ""}</p></> : undefined}
              trailing={formatPrice(price)} />;
          })}
        </RowList>
      </>}
      {places.length > 0 && <section aria-labelledby="nearby-bars">
        <h2 id="nearby-bars">{placeHeading}</h2>
        <RowList label={placeHeading} className="boroughRows listingRead">
          {places.map(({ venue, distanceMetres }) => <RowListItem key={venue.id} href={venueMapUrl(venue.id)}
            title={venue.name} meta={`${venue.kind === "bar" ? "Bar" : "Pub"} · ${stationDistance(distanceMetres)} straight line`}
            detail={!pubs.length && isPubVenueKind(venue.kind) ? (
              <Link<string> prefetch={false} className="listingLink" href={venuePriceContributionUrl(venue.id)}
                aria-label={`${LOG_PRICE_DOOR_LABEL} at ${venue.name}`}>{LOG_PRICE_DOOR_LABEL}</Link>
            ) : undefined} />)}
        </RowList>
      </section>}
      <PlaceBeerLinks landings={beers} />
      {alternative && <p>
        <Link prefetch={false} href={`/stations/${alternative.slug}`} className="listingLink">
          Pint prices near {alternative.name} station
        </Link>
        <br />The station is {stationDistance(alternative.distanceMetres)} away in a straight line.
      </p>}
      <nav className="boroughRoundLinks" aria-label="More London pub guides">
        <Link href="/stations" className="listingLink">All stations</Link>
        <Link prefetch={false} href="/borough" className="listingLink">Compare pint prices across London</Link>
      </nav>
      <p><DataCreditsLink className="listingLink" /></p>
      <p>Station data: Powered by TfL Open Data. Contains OS data © Crown copyright and database rights.</p>
    </BoroughScreen>
  </main>;
}
