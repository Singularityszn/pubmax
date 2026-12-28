import type { PubOffer } from "@/lib/operatorOffers";
import { roxy } from "@/lib/ukBaseClubs";

// The food page gives different prices for alcoholic drinks and an earlier
// Saturday start. Use the shared hours and only the uncontested basket price.
export const roxyHappyHour: PubOffer = {
  venueId: roxy.id, name: roxy.name, address: roxy.address, lat: roxy.lat, lng: roxy.lng,
  area: "Soho", town: roxy.city,
  checkedAt: "2026-12-27T06:09:27.814Z",
  source: "https://www.theroxy.co.uk/happy",
  title: "Two alcohol-free cocktails for £7.70",
  terms: "Day parties and theatre events can change the hours. Check the event before you go.",
  windows: [
    { days: [2, 3, 4, 5], start: "17:00", end: "21:30" },
    { days: [6], start: "17:00", end: "22:30" },
  ],
  // The holiday opening notice does not confirm the normal deal.
  exceptions: { "2026-12-29": [], "2026-12-30": [], "2027-01-02": [] },
};
