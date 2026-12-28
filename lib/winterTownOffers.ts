import type { PubOffer } from "@/lib/operatorOffers";

type WednesdayBranch = Pick<PubOffer, "venueId" | "name" | "town" | "address" | "lat" | "lng" | "checkedAt"> & {
  page: string;
  mealPrice: "£9.95" | "£11.95";
};

// Each of these seven pages confirms both days. The Orpington food price differs.
const wednesdayBranches: WednesdayBranch[] = [
  {
    venueId: "venue-uk-n1567280887", name: "The Buff", town: "Orpington",
    address: "Pinewood Drive, Orpington BR6 9NL", lat: 51.35999, lng: 0.08775,
    page: "greater-london/buff", checkedAt: "2026-12-26T01:56:13.135Z", mealPrice: "£11.95",
  },
  {
    venueId: "venue-uk-n344942096", name: "The Trumpet", town: "Northampton",
    address: "574 Wellingborough Road, Northampton NN3 3JB", lat: 52.25158, lng: -0.8488,
    page: "northamptonshire/trumpet", checkedAt: "2026-12-26T01:53:51.007Z", mealPrice: "£9.95",
  },
  {
    venueId: "venue-uk-w1042222567", name: "The Chequers", town: "Bromley",
    address: "177 Southborough Lane, Bromley BR2 8AP", lat: 51.38976, lng: 0.04763,
    page: "kent/chequers", checkedAt: "2026-12-26T01:56:11.612Z", mealPrice: "£9.95",
  },
  {
    venueId: "venue-uk-w107701080", name: "Master Potters", town: "Cheadle",
    address: "Tean Road, Cheadle, Stoke-on-Trent ST10 1LW", lat: 52.97779, lng: -1.98834,
    page: "staffordshire/master-potter", checkedAt: "2026-12-26T01:56:15.187Z", mealPrice: "£9.95",
  },
  {
    venueId: "venue-uk-w250925438", name: "Brocklehurst Arms", town: "Macclesfield",
    address: "40 Manchester Road, Tytherington, Macclesfield SK10 2HA", lat: 53.27457, lng: -2.12702,
    page: "cheshire/brocklehurst-arms", checkedAt: "2026-12-26T01:56:21.043Z", mealPrice: "£9.95",
  },
  {
    venueId: "venue-uk-w454490339", name: "The Station", town: "Uckfield",
    address: "43 New Town, Uckfield TN22 5DL", lat: 50.96833, lng: 0.09598,
    page: "east-sussex/station-uckfield", checkedAt: "2026-12-26T01:55:03.953Z", mealPrice: "£9.95",
  },
  {
    venueId: "venue-uk-w617081515", name: "The Kings Arms", town: "Billingham",
    address: "Wolviston Road, Billingham TS22 5JP", lat: 54.61658, lng: -1.30187,
    page: "durham/kings-arms", checkedAt: "2026-12-26T01:55:20.872Z", mealPrice: "£9.95",
  },
];

const quaysideMenu = "https://www.slugandlettuce.co.uk/bars/quayside-newcastle/menus";
const everyDay = [0, 1, 2, 3, 4, 5, 6];
const menuPrices = "Menu dated 13 July 2026. Check which drinks can be paired. Excludes sharing serves.";

export const winterTownOffers: PubOffer[] = [
  ...wednesdayBranches.map(({ page, mealPrice, ...branch }): PubOffer => ({
    ...branch, area: branch.town, source: "https://www.greeneking.co.uk/pubs/" + page,
    title: "Burger and a pint for " + mealPrice,
    terms: "The price includes the burger. Check which pints qualify.",
    windows: [], dayDeals: [
      { days: [3] },
      { days: [5], title: "Bottle of fizz for £12.99", terms: "One bottle. Check the brand and size." },
    ],
  })),
  {
    venueId: "venue-mcr-m04ib2", name: "The Winston", town: "Salford", area: "Salford",
    address: "Churchill Way, Salford M6 5BU", lat: 53.486401, lng: -2.2849479,
    checkedAt: "2026-12-26T01:01:04.602Z", source: "https://www.joseph-holt.com/pubs/winston",
    title: "White or rosé Prosecco for £14.45", terms: "One bottle on Fridays, until further notice.",
    windows: [], dayDeals: [{ days: [5] }],
  },
  {
    venueId: "venue-uk-n1455197867", name: "The Slug And Lettuce", area: "Quayside", town: "Newcastle upon Tyne",
    address: "Exchange Buildings, Quayside, Newcastle upon Tyne NE1 3DW", lat: 54.96881, lng: -1.60594,
    checkedAt: "2026-12-27T01:14:36.264Z",
    source: "https://www.slugandlettuce.co.uk/bars/quayside-newcastle/offers/beer-and-wine-offers",
    title: "£4.45 pints and £3.45 bottled Corona",
    terms: "A glass of wine costs £4.75. All day Monday to Thursday. Check which pints qualify.",
    windows: [],
    dayDeals: [
      { days: [1, 2, 3, 4] },
      {
        days: everyDay, source: quaysideMenu, checkedAt: "2026-12-27T01:14:56.000Z",
        title: "Two-for-one cocktails from £13.45",
        terms: [
          menuPrices,
          "£13.45 Piña Colada.",
          "£13.75 Mojito, Spritz, Strawberry Sprinkle, HBD, Pornstar Martini, Sex on the Beach, Cherry Bakewell, Movie Night, Beach Babes or Long Island Iced Tea.",
          "£13.95 Espresso Martini, Woo Woo, Sarti Spritz, Peach Paloma, Sea You Later or Hugo Spritz.",
          "£14.25 Pink Pony Club, Hot Honey Margarita, Zombie, Pineapple Smash, Melon Drama, Hurricane, Great Godfather, Purple Disco Machine, Aperol Spritz, Lychee Limoncello, Harvey Wallbanger, Swiftie or Miami Peach.",
          "£14.45 Watermelon Cooler.",
        ].join("\n"),
      },
      {
        days: everyDay, source: quaysideMenu, checkedAt: "2026-12-27T01:14:56.000Z",
        title: "Two-for-one alcohol-free cocktails from £7.25",
        terms: [
          menuPrices,
          "£7.25 Designated Dolphin or Pink Spritz.",
          "£7.45 Elderflower Fizz.",
          "£7.95 Crodino Spritz or Zombie Zero.",
          "£8.25 Fruity Pornstar Martini.",
        ].join("\n"),
      },
    ],
  },
  {
    venueId: "venue-uk-n5318857043", name: "Rose and Crown", area: "Welling", town: "Welling",
    address: "15 Welling High Street, Welling DA16 1TR", lat: 51.46201, lng: 0.11289,
    checkedAt: "2026-12-27T07:10:46.409Z", source: "https://roseandcrownwelling.co.uk/",
    title: "Draught beer for £5", terms: "Happy hour only. Ask which beers and sizes are available.",
    windows: [
      { days: [1, 2, 3, 4, 5], start: "12:00", end: "15:00", dealId: "welling-beer" },
      {
        days: [1, 2, 3, 4, 5], start: "12:00", end: "15:00", dealId: "welling-spirit",
        title: "Double house spirit and mixer for £5", terms: "House spirits only. Check which mixers qualify.",
      },
      {
        days: [1, 2, 3, 4, 5], start: "12:00", end: "15:00", dealId: "welling-bottles",
        title: "Three bottles for £10", terms: "Price for all three. Check the bottle selection and sizes.",
      },
    ],
  },
  {
    venueId: "venue-uk-w218714898", name: "The Belle", area: "Bassingbourn", town: "Bassingbourn",
    address: "61 North End, Bassingbourn SG8 5NZ", lat: 52.08077, lng: -0.06107,
    checkedAt: "2026-12-25T23:21:24.340Z", source: "https://www.thebellefreehouse.com/",
    title: "Fish and chips with a drink for £19", terms: "Choose a draught beer, house wine or soft drink.",
    windows: [
      { days: [5], start: "12:00", end: "21:00" },
      {
        days: [3, 5], start: "16:00", end: "18:00",
        title: "£1 off selected drinks", terms: "Winchester Club. Draught beers, real ales and medium house wines with nibbles. Ask for the final price.",
      },
    ],
    dayDeals: [
      { days: [4], title: "Pie of the day and a drink for £19" },
      { days: [6], title: "Burger and a pint for £19", terms: "Includes the burger, sides and a pint of your choice." },
    ],
  },
  {
    venueId: "venue-uk-n26164939", name: "The Rose and Crown", town: "Tewin", area: "Tewin",
    address: "Upper Green Road, Tewin AL6 0LE", lat: 51.81739, lng: -0.15642,
    checkedAt: "2026-12-27T07:34:17.600Z", source: "https://www.roseandcrowntewin.co.uk/menus",
    title: "Pie and a drink for £16", terms: "Includes vegetables, gravy and chips or mash. Ask which drinks qualify.",
    windows: [
      { days: [3], start: "12:00", end: "20:00" },
      { days: [6], start: "16:00", end: "18:00", title: "Two spritzers for £14", terms: "Choose any two from the Spritzer Menu." },
    ],
    dayDeals: [
      { days: [4], title: "Burger and a drink for £16", terms: "Choose from the pub’s qualifying drinks." },
      { days: [5], title: "Bottle of Prosecco for £20", terms: "One bottle. Check the size." },
    ],
  },
  {
    venueId: "venue-uk-n304736523", name: "The Five Bells", area: "Burwell", town: "Burwell",
    address: "44 High Street, Burwell CB25 0HD", lat: 52.27126, lng: 0.32771,
    checkedAt: "2026-12-27T07:35:59.303Z", source: "https://www.fivebellsburwell.co.uk/welcome",
    title: "Surf and turf with a drink for £25",
    terms: "Saturday food service only. Includes a 10oz rump steak, prawns and a medium house wine or beer.",
    windows: [
      { days: [6], start: "12:00", end: "15:00" },
      { days: [6], start: "18:00", end: "21:00" },
    ],
  },
];
