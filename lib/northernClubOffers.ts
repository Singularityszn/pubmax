import type { PubOffer } from "@/lib/operatorOffers";
import { acapulco, cruz } from "@/lib/ukBaseClubs";

// The operator gives a cutoff but no fixed opening hour for the Manchester
// events. The days identify the night that starts the visit.
export const northernClubOffers: PubOffer[] = [
  {
    venueId: acapulco.id, name: acapulco.name, address: acapulco.address, lat: 53.72372, lng: -1.86203,
    area: acapulco.city, town: acapulco.city, checkedAt: acapulco.checkedAt, source: acapulco.website,
    title: "75p drinks before 11pm",
    terms: "Friday and Saturday club nights. Entry is separate. Check which drinks and sizes qualify. Day discos have separate terms.",
    windows: [{ days: [5, 6], start: "21:30", end: "23:00" }],
  },
  {
    venueId: cruz.id, name: cruz.name, address: cruz.address, lat: 53.4772, lng: -2.23932,
    area: cruz.city, town: cruz.city, checkedAt: cruz.checkedAt, source: cruz.website,
    title: "Selected drinks for £3",
    terms: "On Tuesday, Thursday and Sunday nights before 3am the next morning. Check the Cruz app for the selection and event terms.",
    windows: [],
    dayDeals: [
      { days: [2, 4, 0] },
      {
        days: [2], title: "Tuesday shot with a drink",
        terms: "One free shot with each drink at B!TCH Tuesdays. Check the Cruz app for availability.",
      },
    ],
  },
];

export const cruzAppOffers = {
  checkedAt: cruz.checkedAt,
  source: cruz.website,
  venueName: cruz.name,
  notice: "Cruz app prices already include the 20% discount. The venue also advertises drinks from £3.20. Check availability for your night.",
  deals: [
    { title: "Shots for £1.50", terms: "Cruz app price. Ask which shots qualify." },
    { title: "Single house vodka and mixer for £5.20", terms: "Cruz app price. Check the mixer selection." },
    { title: "Double house vodka and mixer for £7", terms: "Cruz app price. Check the mixer selection." },
    { title: "Double house vodka and Red Bull for £7", terms: "Cruz app price for the named mixer." },
    { title: "Four premium shots for £12", terms: "Cruz app price for all four." },
    { title: "Four Jägerbombs for £10", terms: "Cruz app price for all four." },
  ],
};
