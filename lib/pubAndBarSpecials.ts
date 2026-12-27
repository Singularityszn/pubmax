import type { PubOffer } from "@/lib/operatorOffers";

const daily = [0, 1, 2, 3, 4, 5, 6];
const weekdays = { days: [1, 2, 3, 4, 5], start: "16:00", end: "19:00" };
const cheltenham = { days: daily, start: "16:00", end: "20:00" };
const chester = { days: [4, 5, 6], start: "17:00", end: "20:00" };
const crawley = { days: [5, 6], start: "20:00", end: "04:00" };
const studentDays = [3, 4, 5]; // Weekdays when NoHo opens.
const students = "Students aged 18+ during opening hours. Subject to availability and offer terms.";

export const pubAndBarSpecials: PubOffer[] = [
  {
    venueId: "venue-uk-w175779831", name: "Over the Yardarm",
    area: "Sheffield", town: "Sheffield", address: "335-337 Abbeydale Road, Nether Edge, Sheffield S7 1FS",
    lat: 53.3604735, lng: -1.4790443, checkedAt: "2026-12-26T07:13:41.917Z",
    source: "https://www.overtheyardarm.com/beers",
    title: "£5 pints on Wednesdays and Thursdays",
    terms: "Stones costs £3.50 instead. Ask the bar about times.",
    windows: [],
    dayDeals: [{ days: [3, 4] }],
  },
  {
    venueId: "venue-uk-w173596941", name: "The Chequers Inn",
    area: "Knebworth", town: "Knebworth", address: "16 London Road, Woolmer Green, Knebworth SG3 6JP",
    lat: 51.8511791, lng: -0.1808346, checkedAt: "2026-12-26T01:39:56.345Z",
    source: "https://chequerspubknebworth.co.uk/pub-offers/",
    title: "£4 pints",
    terms: "Weekday happy hour. Ask which draught drinks qualify.",
    windows: [
      { ...weekdays, dealId: "chequers-pints", pintDeal: true },
      { ...weekdays, dealId: "chequers-spritz", title: "Two spritzes for £10", terms: "Order two during weekday happy hour." },
    ],
  },
  {
    venueId: "venue-uk-w507115055", name: "Bow Bridge Bar",
    area: "Dundee", town: "Dundee", address: "1-5 Mains Road, Dundee DD3 7EZ",
    lat: 56.4709296, lng: -2.975639, checkedAt: "2026-12-26T06:38:34.228Z",
    source: "https://thebowbridgebar.co.uk/",
    title: "£3 pints on Tuesdays",
    terms: "The bar also offers £5 doubles all day Tuesday. Ask which drinks qualify.",
    windows: [],
    dayDeals: [{ days: [2] }],
  },
  {
    venueId: "venue-uk-w387413570", name: "Duke of Sussex",
    area: "Sutton-in-Ashfield", town: "Sutton-in-Ashfield", address: "255 Alfreton Road, Sutton-in-Ashfield NG17 1JN",
    lat: 53.1152685, lng: -1.2871307, checkedAt: "2026-12-25T23:30:54.639Z",
    source: "https://dukeofsussexsutton.co.uk/news-events-offers/",
    title: "Monday Club pints for £3",
    terms: "All cask ales and selected beers. A medium glass of wine costs £4.",
    windows: [],
    dayDeals: [{ days: [1] }],
  },
  {
    venueId: "venue-uk-w166106678", name: "The Old Restoration",
    area: "Cheltenham", town: "Cheltenham", address: "55-57 High Street, Cheltenham GL50 1DX",
    lat: 51.8980536, lng: -2.0709942, checkedAt: "2026-12-26T03:30:36.482Z",
    source: "https://theoldrestoration.com/",
    title: "Four pints for £10",
    terms: "Order four pints together. Ask which beers qualify.",
    windows: [
      { ...cheltenham, dealId: "restoration-four-pints" },
      {
        ...cheltenham, dealId: "restoration-mixer", title: "Single spirit and mixer for £3.50",
        terms: "A double with mixer costs £4.50. Ask which spirits qualify.",
      },
      { ...cheltenham, dealId: "restoration-cocktails", title: "Two cocktails for £10", terms: "Order two cocktails together." },
    ],
  },
  {
    venueId: "venue-uk-n6360996545", name: "Lost In Tokyo",
    area: "Manchester", town: "Manchester", address: "26b Lever Street, Northern Quarter, Manchester M1 1DW",
    lat: 53.4822637, lng: -2.2336098, checkedAt: "2026-12-26T03:32:00.165Z",
    source: "https://lostintokyo.co.uk/",
    title: "San Miguel pint for £5",
    terms: "From opening until 7pm. The 2% service charge is optional.",
    windows: [
      { days: [4], start: "16:00", end: "19:00", pintDeal: true },
      { days: [5], start: "15:00", end: "19:00", pintDeal: true },
      { days: [6], start: "12:00", end: "19:00", pintDeal: true },
      { days: [0], start: "13:00", end: "19:00", pintDeal: true },
    ],
  },
  {
    venueId: "venue-uk-n11665706917", name: "Twisted Lime",
    area: "Brighton", town: "Brighton", address: "1 Middle Street, Brighton BN1 1AL",
    lat: 50.8206506, lng: -0.1434481, checkedAt: "2026-12-26T06:34:15.036Z",
    source: "https://www.twistedbrighton.co.uk/lime-menu.html",
    title: "Selected cocktails for £8.95",
    terms: "Choose a cocktail marked Happy hour on the Twisted Lime menu. All day Sunday to Friday.",
    windows: [],
    dayDeals: [{ days: [0, 1, 2, 3, 4, 5] }],
  },
  {
    venueId: "venue-uk-w441083400", name: "1885 The Pub",
    area: "Stainland", town: "Stainland", address: "The Recreation Ground, Stainland, Halifax HX4 9HF",
    lat: 53.6720458, lng: -1.8826911, checkedAt: "2026-12-25T22:08:37.689Z",
    source: "https://1885thevenue.com/menus/pub-drinks-list/",
    title: "Two cocktails for £14",
    terms: "Order two cocktails from the pub menu on Friday or Saturday.",
    windows: [{ days: [5, 6], start: "20:00", end: "23:00" }],
  },
  {
    venueId: "venue-uk-w43890718", name: "Bar 7 Crawley",
    area: "Crawley", town: "Crawley", address: "7, Pegler Way, Crawley, RH11 7AG",
    lat: 51.11548, lng: -0.19161, checkedAt: "2026-12-27T14:45:28.132Z",
    source: "https://bar7crawley.com/drinks",
    title: "Single spirit and mixer for £4",
    terms: "Friday and Saturday from 8pm until midnight.",
    windows: [
      { ...crawley, end: "00:00", dealId: "bar-seven-spirits" },
      {
        ...crawley, end: "00:00", dealId: "bar-seven-doubles",
        title: "Double spirit and mixer for £5", terms: "Friday and Saturday from 8pm until midnight.",
      },
      { ...crawley, dealId: "bar-seven-cocktails", title: "Two cocktails for £12", terms: "Order two cocktails together." },
      { ...crawley, dealId: "bar-seven-buzzballz", title: "Two BuzzBallz for £10", terms: "Order two BuzzBallz together." },
      { ...crawley, dealId: "bar-seven-shots", title: "Four shots for £10", terms: "Order four shots together." },
      { ...crawley, dealId: "bar-seven-bombs", title: "Three bombs for £10", terms: "Order three bombs together." },
    ],
  },
  {
    venueId: "venue-uk-n6360996551", name: "Noho",
    area: "Northern Quarter", town: "Manchester", address: "Stevenson Square, Manchester, M1 1FB",
    lat: 53.48261, lng: -2.23443, checkedAt: "2026-12-27T14:38:22.299Z",
    source: "https://www.noho-bar.com/student-offers",
    title: "Students get a house lager pint for £3.50",
    terms: students,
    windows: [],
    dayDeals: [
      { days: studentDays },
      { days: studentDays, title: "Students get house wine for £4 a glass", terms: students },
      { days: studentDays, title: "Students get cocktails for £7", terms: students },
      { days: studentDays, title: "Student singles £3.50 and doubles £6", terms: students },
      { days: studentDays, title: "Student bottles and cans for £3.50", terms: students },
      { days: studentDays, title: "Student shooters £3 and BuzzBallz £6", terms: students },
    ],
  },
  {
    venueId: "venue-uk-n14170132810", name: "Bondi Green",
    area: "Paddington", town: "London", address: "1-2 Canalside Walk, Paddington, London W2 1DG",
    lat: 51.51886, lng: -0.17777, checkedAt: "2026-12-27T15:27:09.051Z",
    source: "https://www.daisygreenfood.com/bondi/",
    title: "£5 pints",
    terms: "Weekday happy hour at Bondi Green. Ask which beers qualify.",
    windows: [
      { ...weekdays, dealId: "bondi-pints", pintDeal: true },
      { ...weekdays, dealId: "bondi-cocktails", title: "£10 cocktails", terms: "Ask which cocktails qualify at happy hour." },
      { ...weekdays, dealId: "bondi-champagne", title: "£10 champagne", terms: "Ask about serving size at happy hour." },
    ],
    dayDeals: [
      {
        days: [0, 1], title: "Chicken parmigiana and a drink for £20",
        terms: "Choose a beer or a glass of wine with the meal on Sunday or Monday.",
      },
      {
        days: [0, 6], title: "Weekend brunch for £49.90 per person",
        terms: "Includes 90 minutes of bottomless drinks. Check brunch times and book with the restaurant.",
      },
    ],
  },
  {
    venueId: "venue-uk-w327943327", name: "Turnpike Middlewich",
    area: "Middlewich", town: "Middlewich", address: "78, Warmingham Lane, Middlewich, CW10 0DJ",
    lat: 53.17902, lng: -2.43863, checkedAt: "2026-12-27T15:30:00.715Z",
    source: "https://www.turnpikemiddlewich.co.uk/drink",
    title: "Two classic cocktails for £10",
    terms: "All day, every day on the classic cocktail list.",
    windows: [],
    dayDeals: [
      { days: daily },
      {
        days: [5], title: "Finish the bottle free on Fridays",
        terms: "Buy two 250ml glasses of red, white or rosé wine to get the rest of the bottle free.",
      },
    ],
  },
  {
    venueId: "venue-uk-w532466906", name: "The Cherry Orchard",
    area: "Boughton", town: "Chester", address: "5, Chapel Lane, Chester, CH3 5EN",
    lat: 53.19052, lng: -2.86572, checkedAt: "2026-12-27T15:31:02.732Z",
    source: "https://www.cherryorchardboughton.co.uk/offers",
    title: "Bottle of L’Evento prosecco for £17",
    terms: "Choose L’Evento prosecco or prosecco rosé.",
    windows: [
      { ...chester, dealId: "chester-fizz" },
      {
        ...chester, dealId: "chester-wine-top-up", title: "Finish the wine bottle free",
        terms: "Buy two large glasses of wine to get the rest of the bottle free.",
      },
    ],
    dayDeals: [
      { days: daily, title: "Two cocktails for £9.90", terms: "Any two cocktails from the menu." },
      { days: daily, title: "Two pitchers for £12.50", terms: "Any two pitchers from the menu." },
      { days: daily, title: "Two bombs for £6.85", terms: "Any two bomb drinks." },
      { days: daily, title: "Four shots for the price of three", terms: "Check which shots qualify." },
      { days: daily, title: "Double up for £2 extra", terms: "Upgrade selected drinks from 25ml to 50ml." },
      { days: daily, title: "Double up for £2.50 extra", terms: "Upgrade selected premium drinks from 25ml to 50ml." },
      { days: daily, title: "Free hot drink refill", terms: "One refill per day with a Pub Perks card." },
    ],
  },
  {
    venueId: "venue-uk-w69669127", name: "Green Dragon Inn",
    area: "Exelby", town: "Bedale", address: "High Row, Exelby, Bedale DL8 2HA",
    lat: 54.2783, lng: -1.54979, checkedAt: "2026-12-27T15:26:16.454Z",
    source: "https://exelby-greendragon.co.uk/steak-wine-night/",
    title: "Thursday steak and wine from £24.95",
    terms: "Includes a 175ml house wine. Choose rump for £24.95, sirloin for £27.95 or fillet for £32.95. Thursday evenings only.",
    windows: [],
    dayDeals: [{ days: [4] }],
  },
];
