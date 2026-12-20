import { branches, rules } from "@/data/cornerstone_offers.json";
import { holidays } from "@/lib/decemberOffers";
import type { PubOffer } from "@/lib/operatorOffers";

const daily = [0, 1, 2, 3, 4, 5, 6];

function atPrice(rule: { title: string; terms: string }, price: number) {
  const amount = Number.isInteger(price) ? String(price) : price.toFixed(2);
  return { title: rule.title.replace("{price}", amount), terms: rule.terms };
}

// The branch page gives the price for its own curry and spirit offers.
// A price of null means the pub did not advertise the corresponding deal.
export const cornerstoneOffers = branches.map(({ curryPrice, spiritMixer, retained, ...pub }): PubOffer => ({
  ...pub,
  ...rules.bottles,
  windows: [],
  dayDeals: [
    { days: daily },
    { days: daily, ...rules.shots },
    { days: daily, ...rules.double },
    ...(spiritMixer === null ? [] : [{ days: daily, ...atPrice(rules.spiritMixer, spiritMixer) }]),
    { days: [5, 6, 0], ...rules.fizz },
    ...(curryPrice === null ? [] : [
      { days: [3], ...rules.burger },
      { days: [4], ...rules.chicken },
      { days: [6], ...atPrice(rules.curry, curryPrice) },
    ]),
    ...(retained ?? []),
  ],
  exceptions: holidays,
}));
