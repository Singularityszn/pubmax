import type { PubOffer } from "@/lib/operatorOffers";

const daily = [0, 1, 2, 3, 4, 5, 6];
const brunchDays = [3, 4, 5, 6, 0];
const cheltenham = {
  area: "Cheltenham", town: "Cheltenham",
  checkedAt: "2026-12-27T10:38:26.122Z",
  source: "https://www.loungeandbentleys.co.uk/offers",
  title: "Two cocktails for £13",
  terms: "Or two steintails for £18. Both offers run all day, every day during opening hours.",
};

export const operatorMenuHours: PubOffer[] = [
  {
    venueId: "venue-uk-n251977368", name: "Vault Seventeen",
    area: "Chesham", town: "Chesham", address: "17 High Street, Chesham, HP5 1BG",
    lat: 51.7046, lng: -0.61283,
    checkedAt: "2026-12-27T10:33:36.099Z",
    source: "https://vault17.co.uk/assets/menus/vault17-drinks-menu.pdf",
    title: "Two cocktails for £16",
    terms: "Or buy two large glasses of wine and get the rest of the bottle free.",
    // The menu says daily from 3pm. The bar closes on Mondays and opens at 4pm on Sundays.
    windows: [
      { days: [2, 3, 4, 5, 6], start: "15:00", end: "19:00" },
      { days: [0], start: "16:00", end: "19:00" },
    ],
  },
  {
    venueId: "venue-uk-n5002591269", name: "Call Lane Social",
    area: "Leeds", town: "Leeds", address: "38 Call Lane, Leeds, LS1 6DT",
    lat: 53.79551, lng: -1.54119,
    checkedAt: "2026-12-27T10:47:58.383Z",
    source: "https://calllanesocial.co.uk/about-us/",
    title: "Espresso Martinis and Negronis for £6 each",
    terms: "The £10 Rule of Three includes a Moretti, a Daiquiri and a tequila shot. Check the serving sizes.",
    windows: [{ days: daily, start: "17:00", end: "20:00" }],
  },
  {
    venueId: "venue-uk-n9477107228", name: "Darcy's Bar & Kitchen",
    area: "Bournemouth", town: "Bournemouth", address: "1089 Christchurch Road, Bournemouth, BH7 6BQ",
    lat: 50.73411, lng: -1.81752,
    checkedAt: "2026-12-27T10:46:54.553Z",
    source: "https://www.darcysbar.co.uk/",
    title: "Cocktails for £8 or two for £15",
    terms: "Thursday to Saturday. Check which cocktails qualify.",
    // The operator reopens after Christmas on 5 January.
    windows: [{ days: [4, 5, 6], start: "17:00", end: "19:00", fromDate: "2027-01-05" }],
  },
  {
    venueId: "venue-uk-n4379221093", name: "Cosmic Social",
    area: "Low Fell", town: "Gateshead", address: "490 Durham Road, Low Fell, Gateshead, NE9 6HU",
    lat: 54.93664, lng: -1.60001,
    checkedAt: "2026-12-27T11:02:16.739Z",
    source: "https://cosmicsocial.co.uk/wp-content/uploads/2026/12/Cocktail-Menu-2-1024x722.png",
    title: "Two cocktails for £14",
    terms: "Mix and match. All day Wednesday and Thursday. Friday until 6pm.",
    windows: [
      { days: [3, 4], start: "16:00", end: "23:00" },
      { days: [5], start: "12:00", end: "18:00" },
    ],
  },
  {
    venueId: "venue-uk-w455087794", name: "The WC",
    area: "Bigg Market", town: "Newcastle upon Tyne", address: "Bigg Market, Newcastle upon Tyne, NE1 1UW",
    lat: 54.97112, lng: -1.61357,
    checkedAt: "2026-12-27T03:51:23.187Z",
    source: "https://wcnewcastle.co.uk/wp-content/uploads/2026/07/DOC-20260320-WA0004._compressed.pdf",
    title: "Two Bartenders Choice cocktails for £15",
    terms: "Two mocktails for £10 or two glasses of fizz for £14.50. House red, white or rosé £25 a bottle. " +
      "Optional 10% service charge. The bar may withdraw these offers.",
    windows: [{ days: [1, 2, 3, 4], start: "14:00", end: "19:00" }],
  },
  {
    venueId: "venue-uk-w166151420", name: "Lounge 72", ...cheltenham,
    address: "72 High Street, Cheltenham, GL50 1EG", lat: 51.89821, lng: -2.07191,
    windows: [{ days: daily, start: "15:00", end: "03:00" }],
  },
  {
    venueId: "venue-uk-w166151453", name: "Bentley's", ...cheltenham,
    address: "76 High Street, Cheltenham, GL50 1EG", lat: 51.89831, lng: -2.07196,
    windows: [{ days: daily, start: "16:00", end: "04:00" }],
  },
  {
    venueId: "venue-uk-n27136305", name: "The Hook & Lucianos Restaurant",
    area: "Warsash", town: "Warsash", address: "2 Warsash Road, Warsash, SO31 9HX",
    lat: 50.85305, lng: -1.29966,
    checkedAt: "2026-12-27T10:40:57.291Z",
    source: "https://www.thehookwarsash.co.uk/breakfast-menu/",
    title: "Barista coffee upgrade for £3",
    terms: "Buy a Saturday breakfast to upgrade the included unlimited tea or instant coffee to unlimited barista coffee.",
    windows: [{ days: [6], start: "09:30", end: "12:00" }],
  },
  {
    venueId: "venue-uk-w334209881", name: "Tap House",
    area: "Holmfirth", town: "Holmfirth", address: "3a Victoria Square, Holmfirth, HD9 2DN",
    lat: 53.56958, lng: -1.78608,
    checkedAt: "2026-12-27T10:42:13.909Z",
    source: "https://assets.zyrosite.com/mk3xKoRkoOSkDDbB/elevar-brunch-menu-nov-26-6-GsvVfXelvqfX7Umu.pdf",
    // The Elevar kitchen has separate hours at https://taphouseholmfirth.co.uk/elevar-tap-house
    title: "Elevar coffee from £2.90 and soft drinks from £2",
    terms: "Espresso £2.90, long black £3, cortado or filter £3.20, flat white £3.70, latte, chai or cappuccino £3.90. " +
      "Yorkshire tea £2.80, fruit or herbal £3.10. London Fog or hot chocolate £4, mocha, dirty chai or Spanish latte £4.40, luxury hot chocolate £4.50. " +
      "Half pints of juice £2, Diet Pepsi or orange/lemonade £2.90. Bottles of water (330ml) £2, J20 £3, Appletiser £3.10.",
    windows: [
      { days: brunchDays, start: "09:00", end: "16:00" },
      {
        days: brunchDays, start: "11:30", end: "16:00",
        title: "Elevar house wine from £5.30",
        terms: "House red, white or rosé £5.30 for 125ml, £9.10 for 250ml or £27 a bottle. " +
          "Prosecco £7 for 125ml or £32 a bottle. Rosé Prosecco £33 a bottle. Sangria £14 for a 750ml carafe.",
      },
    ],
    dayDeals: [{
      days: brunchDays, title: "Elevar brunch from £37 per person",
      terms: "Food and 90 minutes of selected drinks. £37 includes Prosecco, house wine, Nook ales and selected draught lager and cider. " +
        "The whole group must upgrade for house spirits (£45) or selected cocktails (£47). Cocktails come in jugs for groups over four. " +
        "Finish one drink before ordering another. Check available sittings.",
      source: "https://assets.zyrosite.com/mk3xKoRkoOSkDDbB/elevar-menus-nov-26-TQ4rYuUALF6No2HS.pdf",
      checkedAt: "2026-12-27T10:42:15.484Z",
    }],
  },
  {
    venueId: "venue-uk-w166217697", name: "The Queen's Tap",
    area: "Swindon", town: "Swindon", address: "74 Station Road, Swindon, SN1 1DG",
    lat: 51.56494, lng: -1.78476,
    checkedAt: "2026-12-27T10:35:19.759Z",
    source: "https://www.queenstapswindon.co.uk/drink/",
    title: "Two classic cocktails for £10",
    terms: "Every day. The spritz list is separate at two for £12.",
    windows: [],
    dayDeals: [
      { days: daily },
      { days: [5], title: "Get the rest of the wine bottle free", terms: "Fridays only. Buy two 250ml glasses of red, white or rosé wine." },
    ],
  },
  {
    venueId: "venue-uk-w470246195", name: "Boot Room Sports Café & Bar",
    area: "Colchester", town: "Colchester", address: "43 St Johns Street, Colchester, CO2 7AD",
    lat: 51.88772, lng: 0.89784,
    checkedAt: "2026-12-27T10:36:30.292Z",
    source: "https://www.thebootroomcolchester.co.uk/food-and-drink/",
    title: "Burger, chips and a soft drink for £15",
    terms: "Includes a soft drink. An alcoholic drink costs £1.30 extra. Ask which drinks qualify.",
    windows: [],
    dayDeals: [
      { days: [2] },
      { days: [3], title: "Pie, chips or mash and a soft drink for £13" },
      { days: [4], title: "Pizza slice and a soft drink for £8" },
      { days: [5], title: "Baguette, chips and a soft drink for £13" },
    ],
  },
  {
    venueId: "venue-uk-n30969136", name: "Oxford Social",
    area: "Oxford Street", town: "Manchester", address: "88-94 Oxford Street, Manchester, M1 5WH",
    lat: 53.47363, lng: -2.24042,
    checkedAt: "2026-12-27T10:36:17.067Z",
    source: "https://oxso.co.uk/menu.html",
    title: "Two for one on cocktails",
    terms: "Every cocktail, all day, every day. Check serving hours at the bar.",
    windows: [],
    dayDeals: [{ days: daily }],
  },
];
