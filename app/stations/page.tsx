import type { Metadata } from "next";
import Link from "next/link";
import SiteNav from "@/components/nav/SiteNav";
import BoroughScreen from "@/app/borough/BoroughScreen";
import StationList from "./StationList";
import GuideShare from "@/components/GuideShare";
import { fiverLine } from "@/lib/stationFiverLine.server";
import { formatGbp } from "@/lib/formatGbp";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { stations, stationSlug } from "@/lib/stationPages";
import "./stations.css";
import "@/components/listing/listing.css";
import "@/app/borough/[slug]/borough.css";

export const metadata: Metadata = infoPageMetadata(
  "/stations",
  "Pubs and bars near your station",
  "Find pubs by London stations. Explore the Fiver Line for pairs of pubs near stops in Manchester, Glasgow and Liverpool.",
);

export default async function StationsPage() {
  const pairs = await fiverLine();
  return <main id="main" className="boroughPage listingShell">
    <SiteNav active="borough" />
    <BoroughScreen kicker="Station guides" title="Find a pint near your station" titleId="stationsHeading" lede="Pick a station for nearby pubs, bars and the pint prices we know." mapHref="/map" mapLabel="Open the map">
      {pairs.length > 0 && <section className="listingRead stationFiver" aria-labelledby="fiver-line">
        <h2 id="fiver-line">The Fiver Line</h2>
        <p>Two pubs by each stop. A named pint at £5 or less on the day shown. Distances are straight lines. Check the walk, price and any conditions before you go.</p>
        {pairs.map(({ city, title, choices }) => {
          const anchor = `fiver-${city}`;
          return <details className="stationGroup" key={city}>
            <summary>{title}</summary>
            <div id={anchor} className="stationPair">
              {choices.map(({ href, name, metres, drink, price, day }) =>
                <Link<string> key={href} href={href} prefetch={false}>
                  <strong>{name} · {metres} m</strong>
                  <span>{drink}, pint · {formatGbp(price)} · <time dateTime={day}>{new Date(day).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })}</time></span>
                </Link>)}
              <GuideShare label="Share both pubs" title={title} path={`/stations#${anchor}`}
                text={`Meet near ${title}? ${choices.map(({ name }) => name).join(" or ")}? Check the prices and walk here.`} />
            </div>
          </details>;
        })}
      </section>}
      <h2>London stations</h2>
      <p>Includes Tube, Overground, Elizabeth line and DLR stations in the London fare zones. Station data: Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights [2019].</p>
      <StationList stations={stations.map(({ name, zone }) => ({ name, zone, slug: stationSlug(name) }))} />
      <Link href="/borough" className="listingLink">Browse by borough</Link>
    </BoroughScreen>
  </main>;
}
