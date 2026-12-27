import type { PubOffer } from "@/lib/operatorOffers";
import { musicHall, oculist } from "@/lib/ukBaseClubs";

// The two products have no advertised time. Keep the totals and quantities
// together, including the operator's optional contribution.
export const musicHallDeals = {
  checkedAt: musicHall.checkedAt,
  source: musicHall.menu,
  venueName: musicHall.name,
  notice: "Check times with the venue before you go.",
  deals: [
    { title: "Two cocktails for £17", terms: "Choose Caribbean Sunrise or Passion Fruit Cooler." },
    { title: "Cocktail carafe for £29.50", terms: "One carafe serves four." },
  ],
};

const student = {
  title: "Student drinks from £3",
  terms: "Students only. Tuaca shots £3. House gin, vodka, tequila or rum with a mixer £4. Amstel, Red Stripe or Orchard Thieves £5. BuzzBalls £7 each or two for £12.",
  checkedAt: "2026-12-27T03:36:16.320Z",
  source: "https://www.oculist.pub/student-drinks-deals-brighton",
  dealId: "students",
};
const rush = "House spirit and mixer £4. Laine beers, Amstel, Red Stripe or cider £5. No size given.";

export const oculistDeals: PubOffer = {
  venueId: oculist.id, name: oculist.name, address: oculist.address, lat: oculist.lat, lng: oculist.lng,
  area: "Brighton", town: "Brighton",
  source: "https://www.oculist.pub/drinks-deals-brighton",
  checkedAt: "2026-12-27T03:36:14.750Z",
  title: "Rush Hour from £4",
  terms: rush,
  windows: [
    { ...student, days: [4], start: "19:00", end: "02:00" },
    // /drink says 20:00 on both nights. The dedicated deals page gives an
    // earlier Friday start. Only their common window can say "On now".
    { days: [5], start: "20:00", end: "23:00", dealId: "rush-hour",
      terms: rush + " Two cocktails for £16. The deals page says 16:00, the drinks page says 20:00. Check before arriving early." },
    { days: [6], start: "20:00", end: "23:00", dealId: "rush-hour" },
    { ...student, days: [6], start: "20:00", end: "01:00" },
    { days: [5, 6], start: "21:00", end: "03:00", dealId: "buzzballs",
      title: "Two BuzzBalls for £12", terms: "One costs £7." },
  ],
  dayDeals: [{ days: [3], title: "Two cocktails for £16", terms: "Wednesday night. Check the start time before you go." }],
  // The seasonal hours at /christmas show an early close on 2 January.
  // They do not confirm that the weekly offers run that night.
  exceptions: { "2027-01-02": [] },
};
