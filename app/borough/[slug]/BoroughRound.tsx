import Link from "next/link";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { stations, stationSlug, STATION_RADIUS_METRES, type Station } from "@/lib/stationPages";
import { areaCandidateForVenue } from "@/lib/areaLanding";
import { venuePriceEvidence } from "@/lib/venuePriceEvidence";
import { formatPrice, type Venue } from "@/lib/venues";

function nearbyGuide(pub: Venue) {
  let closest: Station | null = null;
  let limit = STATION_RADIUS_METRES;
  for (const station of stations) {
    const distance = haversineMeters(pub.latitude, pub.longitude, station.lat, station.lng);
    if (distance <= limit) {
      limit = distance;
      closest = station;
    }
  }
  return closest;
}

// The borough page already supplies pubs in price order. Use only dated,
// named pints. A single pub contributes at most one price to this comparison.
export default function BoroughRound({ pubs }: { pubs: Venue[] }) {
  const rounds = pubs.flatMap((pub) => {
    const pint = areaCandidateForVenue(pub);
    if (!pint?.observedAt) return [];
    const price = comparableVenuePint(pub, null, false);
    if (price === null || price !== pint.priceGbp) return [];
    const evidence = venuePriceEvidence(pub, price, false);
    if (!evidence.observedAt || !evidence.drinkLabel || evidence.servingSize !== "Pint") return [];
    return [{ pub, drink: evidence.drinkLabel, pence: Math.round(price * 100) * 5 }];
  });
  const first = rounds[0];
  if (!first || rounds.length < 2) return null;
  const nearby = nearbyGuide(first.pub);
  const withinBudget = rounds.filter((round) => round.pence <= 2500).length;
  return (
    <section className="boroughSection boroughRound" aria-labelledby="boroughRoundTitle">
      <h2 className="listingSectionTitle" id="boroughRoundTitle">A round for five</h2>
      <p className="listingSectionDek">
        Five pints of {first.drink} at <Link prefetch={false} href={`/pubs/${first.pub.id}`}>{first.pub.name}</Link>
        {" "}would cost <strong>{formatPrice(first.pence / 100)}</strong> at the listed price.
        {" "}At {withinBudget} of {rounds.length} pubs in this comparison, £25 would cover five pints at the lowest listed price.
      </p>
      <div className="boroughRoundLinks">
        <Link className="listingLink" href="/pub-crawl-cost" prefetch={false}>Set your group budget</Link>
        {nearby && <Link className="listingLink" prefetch={false} href={`/stations/${stationSlug(nearby.name)}`}>Pubs near {nearby.name} station</Link>}
      </div>
    </section>
  );
}
