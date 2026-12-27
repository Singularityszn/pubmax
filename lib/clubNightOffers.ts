import { akademia } from "@/lib/akademiaClubMenu";
import { kioki, sonnys } from "@/lib/independentClubMenus";
import type { PubOffer } from "@/lib/operatorOffers";
import { axm, casinoRooms, chemistry, closet, electrik, legacyLounge, orangeRooms, outOutIbiza, tropicana } from "@/lib/ukBaseClubs";

export const clubNightOffers: PubOffer[] = [
  {
    venueId: sonnys.id, name: sonnys.name, address: sonnys.address, lat: 50.72217, lng: -1.86965,
    area: sonnys.city, town: sonnys.city, source: sonnys.menu, checkedAt: sonnys.checkedAt,
    title: "Two cocktails for £20",
    terms: "Excludes Japanese Orchard. Also two draught pints for £12, four selected beer bottles for £12, " +
      "four house shots for £12, two house spirits with mixers for £10 or two bottles of Prosecco for £50.",
    windows: [{ days: [1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00" }],
  },
  {
    venueId: kioki.id, name: kioki.name, address: kioki.address, lat: 51.55145, lng: -1.77386,
    area: kioki.city, town: kioki.city, source: kioki.menu, checkedAt: kioki.checkedAt,
    title: "Two for one on cocktails and mocktails",
    terms: "During public opening hours. Terms apply and the club may withdraw the offer.",
    windows: [
      { days: [5, 6], start: "19:00", end: "06:00" },
      { days: [0], start: "21:00", end: "03:00" },
    ],
  },
  {
    venueId: electrik.id, name: electrik.name, address: electrik.address, lat: 53.40379, lng: -2.98119,
    area: electrik.city, town: electrik.city, checkedAt: "2026-12-27T10:40:32.181Z",
    source: "https://www.electrikliverpool.co.uk/drinks/",
    title: "Student nights · drinks from £2",
    terms: "Sambuca or tequila £2. WKD or Carlsberg £3. Double vodka or gin with a mixer £4, or £3 before midnight with Hey Liverpool. " +
      "Check registration and entry for Indie Disco, Medication or Space.",
    windows: [],
    dayDeals: [{ days: [4, 5, 6] }],
  },
  {
    venueId: closet.id, name: closet.name, address: closet.address, lat: 50.60785, lng: -2.45409,
    area: closet.city, town: closet.city, checkedAt: "2026-12-27T10:49:46.456Z",
    source: "https://closetweymouth.co.uk/events/",
    title: "Thirsty Thursday · Sourz shots for £1",
    terms: "A bottle of VK or Budweiser or a vodka mixer costs £2. Jäger Bombs are three for £5. Cocktails are £4. Check event times.",
    // The club gives door times but does not give the drink offer a start or end time.
    windows: [],
    dayDeals: [
      { days: [4] },
      { days: [5], title: "Two for one on cocktails", terms: "Frantic Fridays. Check event entry and which cocktails qualify." },
    ],
  },
  {
    venueId: casinoRooms.id, name: casinoRooms.name, address: casinoRooms.address, lat: 51.38776, lng: 0.50657,
    area: casinoRooms.city, town: casinoRooms.city, source: casinoRooms.website, checkedAt: casinoRooms.checkedAt,
    title: "Double up on spirits for £2 extra",
    terms: "Friday and Saturday club nights. Pay the single price plus £2 extra. Check ticket requirements.",
    windows: [{ days: [5, 6], start: "23:00", end: "04:00" }],
  },
  {
    venueId: chemistry.id, name: chemistry.name, address: chemistry.address, lat: 51.27442, lng: 1.07688,
    area: chemistry.city, town: chemistry.city, source: chemistry.website, checkedAt: chemistry.checkedAt,
    title: "Wednesday drinks for £2.30",
    terms: "Check the event, entry charge and which drinks and measures qualify.",
    windows: [],
    dayDeals: [{ days: [3] }, { days: [6], title: "Saturday drinks from £2.90" }],
  },
  {
    venueId: orangeRooms.id, name: orangeRooms.name, address: orangeRooms.address, lat: 50.91232, lng: -1.40483,
    area: orangeRooms.city, town: orangeRooms.city, checkedAt: "2026-12-27T12:11:04.889Z",
    source: "https://www.orangerooms.co.uk/bottomless-brunch-southampton",
    title: "Saturday brunch · mocktails £17 or cocktails £27",
    terms: "Two hours per person. Cocktails with food cost £39.95. Book ahead and check the date, fees and last orders. " +
      "Choose cocktails or mocktails when booking. One drink at a time. Late arrivals may have less time.",
    windows: [{ days: [6], start: "18:00", end: "20:00" }],
  },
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
  {
    venueId: legacyLounge.id, name: legacyLounge.name, address: legacyLounge.address,
    area: legacyLounge.city, town: legacyLounge.city, lat: 51.58902, lng: -2.99756,
    checkedAt: legacyLounge.checkedAt, source: legacyLounge.website,
    title: "Birthday Show with AU for £80",
    terms: "Book with your tickets. The total includes a booth for 8 to 12, one bottle and mixers. Limited availability.",
    windows: [],
    dayDeals: [
      { days: [5, 6] },
      { days: [5, 6], title: "Birthday Show with Cîroc for £100" },
      { days: [5, 6], title: "Birthday Show with a bottle choice for £120" },
    ],
  },
  {
    venueId: outOutIbiza.id, name: outOutIbiza.name, address: outOutIbiza.address,
    area: outOutIbiza.city, town: outOutIbiza.city, lat: 50.36835, lng: -4.136,
    checkedAt: outOutIbiza.checkedAt, source: outOutIbiza.website,
    title: "Pints for £3.50",
    terms: "Thursday Sunset Sessions. Check the drinks and offer times with the club.",
    // The published hours describe the DJ sets. No drink window is specified.
    windows: [],
    dayDeals: [{ days: [4] }, { days: [4], title: "Mainline spirits for £3.50" }],
  },
];

export const legacyBooths = {
  checkedAt: legacyLounge.checkedAt,
  source: legacyLounge.website,
  venueName: legacyLounge.name,
  notice: "These are VIP booth totals. The Birthday Show packages have separate prices.",
  deals: [
    { title: "VIP booth with one 70cl bottle for £100", terms: "Book on Fatsoma. Check tickets and availability for your night." },
    { title: "VIP booth with two bottles for £180", terms: "Book on Fatsoma. Check tickets and availability for your night." },
  ],
};
