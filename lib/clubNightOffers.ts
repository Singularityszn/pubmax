import { akademia } from "@/lib/akademiaClubMenu";
import type { PubOffer } from "@/lib/operatorOffers";
import { axm, tropicana } from "@/lib/ukBaseClubs";

export const clubNightOffers: PubOffer[] = [
  {
    venueId: axm.id, name: axm.name, address: axm.address, lat: 55.85952, lng: -4.24847,
    area: axm.city, town: axm.city, source: axm.website, checkedAt: axm.checkedAt,
    title: "Vodka mixers for £2.50",
    terms: "Venom Thursdays at AXM. Check which drinks and sizes qualify.",
    windows: [],
    dayDeals: [
      { days: [4] },
      { days: [4], title: "Shots for £2" },
      { days: [4], title: "Classic Venom for £7" },
    ],
  },
  {
    venueId: tropicana.id, name: tropicana.name, address: tropicana.address, lat: 57.14558, lng: -2.10978,
    area: tropicana.city, town: tropicana.city, checkedAt: "2026-12-27T08:55:35.715Z",
    source: "https://tropicanaaberdeen.co.uk/birthdays",
    title: "40% off drinks with a birthday wristband",
    terms: "Book the birthday package and arrive before 11:30pm. Bring photo ID for the 7-day birthday window. " +
      "Only wristband holders get the discount. Only the birthday guest gets free entry. " +
      "Regular Fridays and Saturdays, subject to capacity. Special events may differ.",
    // Last entry, not the end of the discount. A confirmed calendar slot would be misleading.
    windows: [],
    dayDeals: [{ days: [5, 6], until: "23:30" }],
  },
  {
    venueId: akademia.id, name: akademia.name, address: akademia.address, lat: 51.40622, lng: 0.01703,
    area: akademia.city, town: akademia.city, checkedAt: "2026-12-27T08:57:29.132Z",
    source: "https://www.cocktailakademia.com/menu",
    title: "Two matching cocktails for the price of one",
    terms: "Order the same cocktail twice at the cocktail bar. The second is free. Check opening nights before you go.",
    // The menu gives 6 to 9pm on open days. The venue lists Thursday to Sunday at /info.
    windows: [{ days: [4, 5, 6, 0], start: "18:00", end: "21:00" }],
  },
];
