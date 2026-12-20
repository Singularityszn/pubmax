import chain from "@/data/winter_chain_offers.json";
import { formatPence } from "@/lib/formatGbp";
import { holidays } from "@/lib/decemberOffers";
import type { PubOffer } from "@/lib/operatorOffers";

const wine = {
  title: "Wine Wednesday for £7.99 a bottle",
  terms: "Choose I Heart Sauvignon Blanc, I Heart Cabernet Sauvignon or I Heart Blush Pinot Grigio. Alcohol 18+. Bring ID. Subject to stock and alcohol service hours. No other offers or discounts.",
};
const fizz = {
  title: "Fizzy Friday for £11 a bottle",
  terms: "Choose Prosecco DOC or Pink Prosecco DOC. Alcohol 18+. Bring ID. Subject to stock and alcohol service hours. No other offers or discounts.",
};
const alcoholFree = {
  title: "Two selected alcohol-free bottles for £6",
  terms: "Monday to Friday only. Choose selected alcohol-free fizz, beer or cider. Guinness 0% is excluded. Confirm the selection and full terms at the bar. No other promotions or discounts. Subject to stock and service hours.",
};
const pintTerms = "All day from 1 June 2026, while stocked. Order at the till or via the Greene King Order & Pay app. UK residents aged 18+ only. Challenge 25 applies. No other offers, vouchers or discounts.";

type Branch = Pick<PubOffer, "venueId" | "name" | "town" | "address" | "lat" | "lng" | "source" | "checkedAt">;

function location({ venueId, name, town, address, lat, lng, source, checkedAt }: Branch) {
  return { venueId, name, town, area: town, address, lat, lng, source, checkedAt, windows: [], exceptions: holidays };
}

const fridayFizz = {
  title: "Friday fizz for £12.99 a bottle",
  terms: "Every Friday. The pub does not name the fizz. Check the selection and service times at the bar. Alcohol 18+ only.",
};

// Each branch has its own observed prices and evidence. A weekday without
// confirmed service times is never a calendar window.
export const winterChainOffers: PubOffer[] = [
  ...chain.pints.map((branch): PubOffer => ({
    ...location(branch),
    title: `Carlsberg ${formatPence(branch.carlsbergPence)} and Madri Excepcional ${formatPence(branch.madriPence)} a pint`,
    terms: pintTerms,
    dayDeals: [{ days: [0, 1, 2, 3, 4, 5, 6] }],
  })),
  ...chain.weekly.map((branch): PubOffer => ({
    ...location(branch),
    ...wine,
    dayDeals: [
      { days: [3] },
      { days: [5], ...fizz },
      { days: [1, 2, 3, 4, 5], ...alcoholFree, source: branch.lowSource, checkedAt: branch.lowCheckedAt },
    ],
  })),
  ...chain.alcoholFree.map((branch): PubOffer => ({
    ...location(branch),
    ...alcoholFree,
    dayDeals: [{ days: [1, 2, 3, 4, 5] }],
  })),
  ...chain.burger.map((branch): PubOffer => ({
    ...location(branch),
    title: `Wednesday burger and pint for ${formatPence(branch.mealPence)}`,
    terms: "Every Wednesday, choose any burger with a pint. Ask the pub which drinks qualify and when food is served. Alcohol 18+ only.",
    dayDeals: branch.fridayFizz ? [{ days: [3] }, { days: [5], ...fridayFizz }] : [{ days: [3] }],
  })),
];
