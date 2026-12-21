import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { formatPence } from "@/lib/formatGbp";
import type { StreetRound } from "@/lib/streetRound.server";

export function streetRoundCopy(round: StreetRound) {
  const [a, b] = round.venues;
  const times = round.venues.map((pub) => Date.parse(pub.date));
  const start = formatObservedDate(new Date(Math.min(...times)));
  const end = formatObservedDate(new Date(Math.max(...times)));
  const period = start === end ? start : `${start} to ${end}`;
  const title = `${round.quantity} pints of ${round.drinkLabel} on ${round.street}`;
  const totals = `${formatPence(a.totalPence)} at ${a.name} or ${formatPence(b.totalPence)} at ${b.name}.`;
  const difference = round.differencePence
    ? `${formatPence(round.differencePence)} between the two rounds.`
    : "The same price at both pubs.";
  return { title, totals, difference, period };
}
