import type { Metadata, Route } from "next";
import Link from "next/link";
import { cache } from "react";
import DataCreditsLink from "@/components/legal/DataCreditsLink";
import JsonLd from "@/components/seo/JsonLd";
import { getCity } from "@/lib/cities";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";
import { readCityVenueIndex, venueMapUrl } from "@/lib/venueIndex";
import { notFound } from "next/navigation";
import SiteNav from "@/components/nav/SiteNav";
import { RowList, RowListItem } from "@/components/ui/row-list";

import BoroughScreen from "@/app/borough/BoroughScreen";
import { formatDistance } from "@/lib/formatDistance";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { nearbyPricedStation, nearbyStationPlaces, nearbyStationPubs, stationFromSlug, stationPintVenues } from "@/lib/stationPages";
import { venuePriceEvidence } from "@/lib/venuePriceEvidence";
import { formatPrice } from "@/lib/venues";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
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
  const pubs = nearbyStationPubs(station, venues);
  const places = nearbyStationPlaces(station, Array.from(index?.values() ?? [], ({ venue }) => venue), selectable, pubs);
  const first = pubs[0];
  const hasBars = places.some(({ venue }) => venue.kind === "bar");
  const hasPubs = first || places.some(({ venue }) => venue.kind !== "bar");
  const kind = hasBars ? (hasPubs ? "Pubs and bars" : "Bars") : "Pubs";
  const title = `${kind} near ${station.name} station`;
  const drink = first && venuePriceEvidence(first.venue, first.price, true).drinkLabel;
  const answer = first
    ? `The cheapest listed pint within 1 km of ${station.name} station is ${formatPrice(first.price)}${drink ? ` for ${drink}` : ""} at ${first.venue.name}.`
    : `We have no listed pint prices within 1 km of ${station.name} station yet.`;
  const alternative = !first && !places.length ? nearbyPricedStation(station, venues) : null;
  const target = first ? (selectable?.has(first.venue.id) ? first.venue : null) : places[0]?.venue;
  return { station, pubs, places, title, answer, target, alternative };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { title, answer, pubs, places } = await stationGuide(slug);
  return {
    title: pubs[0] ? `${title} | Pints from ${formatPrice(pubs[0].price)}` : title,
    description: !pubs.length && places[0] ? `${answer} Find ${places[0].venue.name} on the map.` : answer,
    alternates: { canonical: `/stations/${slug}` },
  };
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
  const { station, pubs, places, title, answer, target, alternative } = await stationGuide(slug);
  const placeHeading = pubs.length ? "Nearby bars" : "Nearby on the map";
  return <main id="main" className="boroughPage listingShell">
    {pubs.length > 0 && <JsonLd data={pricedLandingJsonLd({
      breadcrumb: [
        { name: "PUBMAXX", path: "/" },
        { name: "London stations", path: "/stations" },
        { name: title, path: `/stations/${slug}` },
      ],
      listName: `Listed pint prices near ${station.name} station`,
      rows: pubs.map(({ venue }, index) => ({ rank: index + 1, venueId: venue.id, venueName: venue.name })),
    })} />}
    <SiteNav active="borough" />
    <BoroughScreen
      kicker={`London · Zone ${station.zone}`}
      title={title}
      titleId="stationHeading"
      lede={answer}
      mapHref={target ? venueMapUrl(target.id) : "/map"}
      mapLabel={!target ? "Open the map" : pubs.length ? "Show this pint on the map" : "Show the closest place"}
    >
      {pubs.length > 0 && places.length > 0 && <a href="#nearby-bars" className="listingLink">Nearby bars</a>}
      {pubs.length > 0 && <>
        <p>We measure the 1 km radius in a straight line. The walk can be longer.</p>
        <RowList label={`Pubs near ${station.name}`} className="boroughRows listingRead">
          {pubs.map(({ venue, price, distanceMetres, street }) => {
            const evidence = price === null ? null : venuePriceEvidence(venue, price, true);
            const distance = stationDistance(distanceMetres);
            const minutes = walkMinutesFromKm(distanceMetres / 1000);
            return <RowListItem key={venue.id} href={`/pubs/${encodeURIComponent(venue.id)}#ledger` as Route} title={venue.name}
              meta={`${distance} ${street ? "estimated walk" : "straight line"} · about ${minutes} min${street ? " on foot" : " (straight-line estimate)"}`}
              detail={evidence ? <><p>{evidence.drinkLabel ?? "Drink not recorded"}{evidence.servingSize ? ` · ${evidence.servingSize}` : ""}</p></> : undefined}
              trailing={price === null ? "No comparable pint price" : formatPrice(price)} />;
          })}
        </RowList>
      </>}
      {places.length > 0 && <section aria-labelledby="nearby-bars">
        <h2 id="nearby-bars">{placeHeading}</h2>
        <RowList label={placeHeading} className="boroughRows listingRead">
          {places.map(({ venue, distanceMetres }) => <RowListItem key={venue.id} href={venueMapUrl(venue.id)}
            title={venue.name} meta={`${venue.kind === "bar" ? "Bar" : "Pub"} · ${stationDistance(distanceMetres)} straight line`} />)}
        </RowList>
      </section>}
      {alternative && <p>
        <Link prefetch={false} href={`/stations/${alternative.slug}`} className="listingLink">
          Pint prices near {alternative.name} station
        </Link>
        <br />The station is {stationDistance(alternative.distanceMetres)} away in a straight line.
      </p>}
      <Link href="/stations" className="listingLink">All stations</Link>
      <p><DataCreditsLink className="listingLink" /></p>
      <p>Station data: Powered by TfL Open Data. Contains OS data © Crown copyright and database rights.</p>
    </BoroughScreen>
  </main>;
}
