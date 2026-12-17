import type { PubOffer } from "@/lib/operatorOffers";

// The operator states which days qualify but gives no service times.
export const decemberDayDeals: PubOffer[] = [
  {
    venueId: "venue-uk-n889043725",
    name: "The Keys Bar",
    area: "St Andrews",
    town: "St Andrews",
    address: "87 Market Street, St Andrews KY16 9NX",
    lat: 56.3405408,
    lng: -2.7958466,
    checkedAt: "2026-12-17T15:30:11.665Z",
    source: "https://www.thekeysbar.co.uk/",
    title: "Pint of Tennent’s and a toastie for £7.95",
    terms: "Monday to Thursday at the former Cross Keys. Choose from cheese, ham, haggis, tomato, onion and pickle.",
    windows: [],
    dayDeals: [{ days: [1, 2, 3, 4] }],
    exceptions: { "2027-01-04": [] },
  },
  {
    venueId: "venue-m5hwrg",
    name: "The Chamberlayne",
    area: "Kensal Rise",
    town: "London",
    address: "83, Chamberlayne Road, London, NW10 3ND",
    lat: 51.5340706,
    lng: -0.2186709,
    checkedAt: "2026-12-17T15:29:53.892Z",
    source: "https://thechamberlayne.com/whats-on",
    title: "Two cocktails for £18",
    terms: "Thursday deal. Ask the bar which cocktails qualify.",
    windows: [],
    dayDeals: [{ days: [4] }],
  },
];
