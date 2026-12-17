import { holidays } from "@/lib/decemberOffers";
import type { PubOffer } from "@/lib/operatorOffers";

export const decemberRegionalOffers: PubOffer[] = [
  {
    venueId: "venue-uk-w814322029",
    name: "The Swan Inn",
    area: "Braybrooke",
    town: "Braybrooke",
    address: "18 Griffin Road, Braybrooke LE16 8LH",
    lat: 52.4511879,
    lng: -0.8769764,
    checkedAt: "2026-12-17T18:28:58.568Z",
    source: "https://theswanatbraybrooke.com/menus",
    title: "£39.50 steak night for two",
    terms: "Two 8oz ribeye steaks with a bottle of house wine or two pints of beer. Extra sides and sauces cost more.",
    // The Wednesday Steak Night listing at /eat confirms the service window.
    windows: [{ days: [3], start: "18:00", end: "21:00" }],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-n502883638",
    name: "Farm Tavern",
    area: "Hove",
    town: "Hove",
    address: "13 Farm Road, Hove BN3 1FB",
    lat: 50.8267339,
    lng: -0.1591458,
    checkedAt: "2026-12-17T18:33:59.063Z",
    source: "https://www.thefarmhove.com/events",
    title: "Two margaritas for £13",
    terms: "Thursdays only.",
    windows: [],
    dayDeals: [{ days: [4] }],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-n3852071707",
    name: "The Dean Tavern",
    area: "Newtongrange",
    town: "Newtongrange",
    address: "80 Main Street, Newtongrange, Dalkeith EH22 4NA",
    lat: 55.8688602,
    lng: -3.068817,
    checkedAt: "2026-12-16T18:01:11.078Z",
    source: "https://www.deantavern.co.uk/food",
    title: "Sunday pizza and a pint for £15",
    terms: "Margherita pizza with one topping and any pint. Bookings for eight or more require a deposit.",
    windows: [],
    dayDeals: [{ days: [0] }],
    // The tavern lists a festive event on 27 December without confirming the deal.
    exceptions: { ...holidays, "2026-12-27": [] },
  },
];
