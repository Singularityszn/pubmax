import type { PubOffer } from "@/lib/operatorOffers";

const prebook = "Christmas menu until 9 January. Return the booking form at least a week ahead with a non-refundable £10 deposit per person.";
const meal = "Includes regular tea or coffee and a mini mince pie. " + prebook;
const daily = [0, 1, 2, 3, 4, 5, 6];
const thursdayFriday = { days: [4, 5], start: "17:00", end: "20:00" };

export const localWinterOffers: PubOffer[] = [
  {
    venueId: "venue-uk-w160941197", name: "The Wildman", area: "Norwich", town: "Norwich",
    address: "29 Bedford Street, Norwich NR2 1AG", lat: 52.62989, lng: 1.29558,
    checkedAt: "2026-12-27T06:32:21.684Z", source: "https://www.wildmannorwich.co.uk/",
    title: "Two cocktails or double gins for £14",
    terms: "Two cocktails or two double gins with mixers. Ask if you can mix the two options.",
    windows: [{ days: daily, start: "16:00", end: "20:00" }],
  },
  {
    venueId: "venue-uk-w984808982", name: "The Red Lion", area: "Needham", town: "Needham",
    address: "117 High Road, Needham IP20 9LG", lat: 52.38415, lng: 1.26941,
    checkedAt: "2026-12-27T06:37:29.164Z",
    source: "https://theredlionneedham.co.uk/wp-content/uploads/2026/11/Friday-Early-Birds-A5.pdf",
    title: "Friday main and a drink for £14",
    terms: "Early Birds main course with a pint of real ale or lager, a glass of house wine, Coke or lemonade. Check the food choices and allergens.",
    windows: [{ days: [5], start: "17:30", end: "19:00" }],
  },
  {
    venueId: "venue-uk-w400666379", name: "The Windmill", area: "Breadsall", town: "Derby",
    address: "Hill Top, Derby DE21 4FY", lat: 52.94964, lng: -1.4422,
    checkedAt: "2026-12-27T06:32:52.595Z",
    source: "https://www.thewindmillderby.co.uk/wp-content/uploads/go-x/u/b33c7a5a-74e8-45d4-89e7-46e74fe104d5/Sunday-Menu-8.pdf",
    title: "Glass of Champagne for £11.50",
    terms: "Sunday menu only. The venue gives no glass size or hours. Check if you need to order food.",
    windows: [],
    dayDeals: [{ days: [0] }],
  },
  {
    venueId: "venue-uk-w115609052", name: "The Guinea", area: "Moggerhanger", town: "Moggerhanger",
    address: "Bedford Road, Moggerhanger MK44 3RG", lat: 52.12957, lng: -0.33397,
    checkedAt: "2026-12-27T06:34:44.187Z",
    source: "https://www.guineamoggerhanger.co.uk/special_menus/copy%20of%20copy%20of%20updated%20-%20guinea%20menu%204.pdf",
    title: "Mulled wine for £5.95", terms: "One glass. " + prebook,
    endDate: "2027-01-09", windows: [],
    dayDeals: [
      { days: daily },
      { days: daily, title: "Winter Pimms for £7.95", terms: "One glass. " + prebook },
      { days: daily, title: "Two courses for £35.95", terms: meal },
      { days: daily, title: "Three courses for £42.95", terms: meal },
    ],
  },
  {
    venueId: "venue-uk-n9837391906", name: "The Hourglass Bar", area: "Halifax", town: "Halifax",
    address: "2A Albion Street, Halifax HX1 1DU", lat: 53.72184, lng: -1.85944,
    checkedAt: "2026-12-27T06:31:01.732Z", source: "https://thehourglassbar.com/menu/",
    title: "Two matching classic cocktails for £14",
    terms: "Choose two of the same classic cocktail. Excludes bank holidays and Live at The Piece Hall gig days.",
    // The concert calendar on 27 December lists no summer series dates before May.
    // Check it again before extending this offer beyond the current review period.
    endDate: "2027-01-26",
    windows: [{ days: [0, 1, 2, 3, 4, 5], start: "14:00", end: "20:00" }],
    dayDeals: [
      { days: [3], title: "Selected wine bottles for £18", terms: "Chardonnay, Merlot or Zinfandel on Wednesdays. Check the bottle size." },
      { days: [5], title: "Il Caggio Prosecco for £18", terms: "One bottle. All day Friday. Check the bottle size." },
    ],
  },
  {
    venueId: "venue-uk-n2296702410", name: "Juicebar", area: "Nottingham", town: "Nottingham",
    address: "26 Lower Parliament Street, Nottingham NG1 3DA", lat: 52.95513, lng: -1.14525,
    checkedAt: "2026-12-27T06:30:53.933Z", source: "https://thatjuicebar.com/",
    title: "House cocktails for £6.50",
    terms: "From opening until 10pm. Check which cocktails are on the house list.",
    windows: [
      { days: [0, 3, 4, 5], start: "17:00", end: "22:00" },
      { days: [6], start: "15:00", end: "22:00" },
    ],
  },
  {
    venueId: "venue-uk-n12636297193", name: "Poco Sociale", area: "Loughborough", town: "Loughborough",
    address: "14 Biggin Street, Loughborough LE11 1UA", lat: 52.77264, lng: -1.20666,
    checkedAt: "2026-12-26T03:34:47.109Z", source: "https://pocosociale.co.uk/",
    title: "Two selected cocktails for £13",
    terms: "Check the selection and whether both cocktails must be the same.",
    windows: [
      { ...thursdayFriday, dealId: "poco-cocktails" },
      { ...thursdayFriday, dealId: "poco-wine", title: "Wine and nibbles for £23", terms: "One bottle of house wine with nibbles. Ask about allergens." },
      { ...thursdayFriday, dealId: "poco-prosecco", title: "Prosecco and nibbles for £25", terms: "One bottle of Prosecco with nibbles. Ask about allergens." },
    ],
  },
];
