import { stationDisplayName } from "@/lib/stationSearch";
import Link from "next/link";
import type { Route } from "next";
import type { StreetRound } from "@/lib/streetRound.server";
import { streetRoundCopy } from "@/lib/streetRoundCopy";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { stations, stationSlug, STATION_RADIUS_METRES, type Station } from "@/lib/stationPages";
import { areaCandidateForVenue } from "@/lib/areaLanding";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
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
export function boroughRounds(pubs: Venue[]) {
  const rounds = pubs.flatMap((pub) => {
    const pint = areaCandidateForVenue(pub);
    const at = pintObservationTime(pint?.observedAt ?? undefined);
    if (at === null || !pint?.pintName?.trim()) return [];
    const price = comparableVenuePint(pub, null, false);
    if (price === null || price !== pint.priceGbp) return [];
    return [{ pub, drink: formatDrinkTagName(pint.pintName), pence: Math.round(price * 100) * 5, at }];
  });
  const first = rounds[0];
  if (!first || rounds.length < 2) return null;
  const dates = rounds.map((round) => round.at);
  const start = formatObservedDate(new Date(Math.min(...dates)));
  const end = formatObservedDate(new Date(Math.max(...dates)));
  const withinBudget = rounds.filter((round) => round.pence <= 2500).length;
  const total = formatPrice(first.pence / 100);
  return { first, start, end, withinBudget, count: rounds.length, total };
}

type Rounds = ReturnType<typeof boroughRounds>;

// Only shorten the sentence when the opening pint is the very same listing.
export function roundHeadline(rounds: Rounds, venueId: string | undefined) {
  if (!rounds) return null;
  const { first, total } = rounds;
  return first.pub.id === venueId
    ? `Five pints would cost ${total}.`
    : `Five pints of ${first.drink} at ${first.pub.name} would cost ${total}.`;
}

export default function BoroughRound({ rounds, comparison }: {
  rounds: Rounds;
  comparison: { round: StreetRound; href: Route } | null;
}) {
  if (!rounds) return null;
  const { first, start, end, withinBudget, count, total } = rounds;
  const nearby = nearbyGuide(first.pub);
  const copy = comparison && streetRoundCopy(comparison.round);
  return (
    <section className="boroughSection boroughRound" aria-labelledby="boroughRoundTitle">
      <h2 className="listingSectionTitle" id="boroughRoundTitle">{copy ? "What does a round cost?" : "A round for five"}</h2>
      <p className="listingSectionDek">
        Five pints of {first.drink} at <Link prefetch={false} href={`/pubs/${first.pub.id}`}>{first.pub.name}</Link>
        {" "}would cost <strong>{total}</strong> at the listed price.
        {" "}{withinBudget === 0
          ? `None of the ${count} pubs in this comparison listed a pint at £5 or less.`
          : `${withinBudget} of ${count} pubs listed a pint at £5 or less. That puts a round within £25.`}
        {" "}Prices recorded {start === end ? `on ${start}.` : `from ${start} to ${end}.`}
      </p>
      {comparison && copy && <p className="listingSectionDek">
        <Link<string> prefetch={false} href={comparison.href}>{copy.title}</Link>. {copy.totals} Prices listed {copy.period}.
      </p>}
      <div className="boroughRoundLinks">
        <Link className="listingLink" href="/pub-crawl-cost" prefetch={false}>Set your group budget</Link>
        {nearby && <Link className="listingLink" prefetch={false} href={`/stations/${stationSlug(nearby.name)}`}>Pubs near {stationDisplayName(nearby.name)}</Link>}
      </div>
    </section>
  );
}
