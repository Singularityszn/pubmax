import type { PubOffer } from "@/lib/operatorOffers";

const everyDay = [0, 1, 2, 3, 4, 5, 6];
const weekdays = [1, 2, 3, 4, 5];

// These six branches each publish the same two offers. The spritz pair has no stated days.
const cocktailsAndWine = {
  title: "Two classic cocktails for £10",
  terms: "All day, every day on the classic cocktail list.",
  windows: [],
  dayDeals: [
    { days: everyDay },
    {
      days: [5],
      title: "Finish the bottle free on Fridays",
      terms: "Buy two 250ml glasses of red, white or rosé wine to get the rest of the bottle free.",
    },
  ],
} satisfies Pick<PubOffer, "title" | "terms" | "windows" | "dayDeals">;

const shoreditch = { days: weekdays, start: "15:00", end: "19:00" };
const camberley = { days: [4, 5, 6], start: "17:00", end: "20:00" };

export const weekdayAndDailyOffers: PubOffer[] = [
  {
    venueId: "venue-uk-n4719455375", name: "Phoenix Public House",
    area: "Corby", town: "Corby", address: "129, Beanfield Avenue, Corby, NN18 0AY",
    lat: 52.48828, lng: -0.7249,
    checkedAt: "2026-12-27T11:38:30.908Z",
    source: "https://www.phoenixcorby.co.uk/drink/",
    ...cocktailsAndWine,
  },
  {
    venueId: "venue-uk-n3012187525", name: "The Mill Tavern",
    area: "Flint", town: "Flint", address: "80 Northop Road, Flint, CH6 5LQ",
    lat: 53.24191, lng: -3.13867,
    checkedAt: "2026-12-27T12:23:01.621Z",
    source: "https://www.milltavernflint.com/drink/",
    ...cocktailsAndWine,
    windows: [
      {
        days: [1, 2, 3, 4, 5, 6], start: "12:00", end: "17:00",
        title: "Lunch and a drink from £8.99",
        terms: "Choose a selected lunch with draught lager, cider or ale, a house wine or a soft drink. The steak and mushroom sandwich costs £2 extra.",
        source: "https://www.milltavernflint.com/food/",
        checkedAt: "2026-12-27T12:23:02.796Z",
      },
    ],
  },
  {
    venueId: "venue-uk-n700447199", name: "White Lion",
    area: "Buckley", town: "Buckley", address: "Mold Road, Buckley, CH7 2NH",
    lat: 53.1681, lng: -3.0868,
    checkedAt: "2026-12-27T13:28:23.525Z",
    source: "https://www.whitelionbuckley.com/drink/",
    ...cocktailsAndWine,
  },
  {
    venueId: "venue-uk-n30730151", name: "The Four Chesnuts",
    area: "Chichester", town: "Chichester", address: "234, Oving Road, Chichester, PO19 7EJ",
    lat: 50.83641, lng: -0.76666,
    checkedAt: "2026-12-27T14:11:02.877Z",
    source: "https://www.thefourchesnutschichester.co.uk/drink",
    ...cocktailsAndWine,
  },
  {
    venueId: "venue-uk-w265073309", name: "The Golden Arrow",
    area: "Folkestone", town: "Folkestone", address: "89, Enbrook Valley, Folkestone, CT20 3NE",
    lat: 51.08229, lng: 1.14554,
    checkedAt: "2026-12-27T14:23:06.171Z",
    source: "https://www.goldenarrowfolkestone.co.uk/drink",
    ...cocktailsAndWine,
  },
  {
    venueId: "venue-uk-w649543663", name: "The Railway Inn",
    area: "St Agnes", town: "St Agnes", address: "10, Vicarage Road, St. Agnes, TR5 0TJ",
    lat: 50.30935, lng: -5.20332,
    checkedAt: "2026-12-27T14:27:56.820Z",
    source: "https://www.railwaystagnes.co.uk/drink",
    ...cocktailsAndWine,
  },
  {
    venueId: "venue-uk-n8958402711", name: "Dreams Pub & Grub",
    area: "Trusthorpe", town: "Mablethorpe", address: "Sutton Road, Mablethorpe, LN12 2PE",
    lat: 53.33179, lng: 0.27276,
    checkedAt: "2026-12-27T12:40:39.646Z",
    source: "https://www.trusvillehh.co.uk/dreams-bar-trusthorpe/",
    title: "Selected pints for £2.80",
    terms: "Fosters, John Smiths or Strongbow. All day, every day at Trusville Holiday Homes. Check access before travelling.",
    windows: [],
    dayDeals: [{ days: everyDay }],
  },
  {
    venueId: "venue-uk-n1963875541", name: "The Corner Shop",
    area: "Shoreditch", town: "London", address: "123, Shoreditch High Street, London, E1 6JE",
    lat: 51.5271, lng: -0.0782,
    checkedAt: "2026-12-27T13:05:34.642Z",
    source: "https://www.thecornershopbar.co.uk/",
    title: "Two pints of Budweiser for £9",
    terms: "Buy both pints during happy hour. The bar’s terms apply.",
    windows: [
      { ...shoreditch, dealId: "shoreditch-budweiser-pair" },
      {
        ...shoreditch, dealId: "shoreditch-cocktail-pair",
        title: "Two selected cocktails for £15",
        terms: "Ask which cocktails are included in happy hour.",
      },
    ],
  },
  {
    venueId: "venue-uk-n14290599201", name: "Liquor Store",
    area: "Blackfriars Street", town: "Manchester", address: "40, Blackfriars Street, M3 2EG",
    lat: 53.48336, lng: -2.24729,
    checkedAt: "2026-12-27T12:19:16.522Z",
    source: "https://theliquorstore.co.uk/wp-content/uploads/2026/10/Liquor-Store-Drinks-Menu-2026-Web-V4-OCT.pdf",
    title: "Two Madri pints for £11",
    terms: "Each £11 deal covers a full order. Other choices include three bottles of Cruzcampo, two 175ml glasses of wine or two glasses of prosecco.",
    windows: [{ days: [0, 1, 2, 3, 4], start: "19:00", end: "23:00" }],
  },
  {
    venueId: "venue-uk-n3358823520", name: "The Social",
    area: "Fitzrovia", town: "London", address: "5, Little Portland Street, London, W1W 7JD",
    lat: 51.51732, lng: -0.14082,
    checkedAt: "2026-12-27T00:39:59.724Z",
    source: "https://www.thesocial.com/",
    title: "Members get £5 pints",
    terms: "Free membership required. Ask which pints qualify. The bar advertises this daily. Weekend opening hours are uncertain.",
    windows: [{ days: weekdays, start: "17:00", end: "20:00", pintDeal: true }],
  },
  {
    venueId: "venue-uk-n2657956790", name: "The Four Horseshoes",
    area: "Camberley", town: "Camberley", address: "75, Frimley Road, Camberley, GU15 3EQ",
    lat: 51.33075, lng: -0.75635,
    checkedAt: "2026-12-27T14:24:32.558Z",
    source: "https://www.fourhorseshoescamberley.co.uk/offers",
    title: "Bottle of L’Evento prosecco for £19",
    terms: "Choose L’Evento prosecco or prosecco rosé.",
    windows: [
      { ...camberley, dealId: "camberley-fizz-bottle" },
      {
        ...camberley, dealId: "camberley-wine-top-up",
        title: "Finish the wine bottle free",
        terms: "Buy two large glasses of wine to get the rest of the bottle free.",
      },
    ],
    dayDeals: [
      { days: everyDay, title: "Two cocktails for £10.90", terms: "Any two cocktails from the menu." },
      { days: everyDay, title: "Two pitchers for £13.50", terms: "Any two pitchers from the menu." },
      { days: everyDay, title: "Two bombs for £7.85", terms: "Any two bomb drinks." },
      { days: everyDay, title: "Four shots for the price of three", terms: "Check which shots qualify." },
      { days: everyDay, title: "Double up for £2 extra", terms: "Upgrade selected drinks from 25ml to 50ml." },
      { days: everyDay, title: "Double up for £2.50 extra", terms: "Upgrade selected premium drinks from 25ml to 50ml." },
      { days: everyDay, title: "Free hot drink refill", terms: "One refill per day with a Pub Perks card." },
    ],
  },
  {
    venueId: "venue-uk-w172297018", name: "The Mad House",
    area: "Dean Street", town: "Newcastle upon Tyne", address: "10, Dean Street, Newcastle upon Tyne, NE1 1PG",
    lat: 54.96978, lng: -1.6094,
    checkedAt: "2026-12-27T14:26:27.263Z",
    source: "https://themadhousenewcastle.co.uk/dean-street/cocktails/",
    title: "Two matching cocktails for £16",
    terms: "Order two of the same starred cocktail at Dean Street. Available throughout opening hours except Saturdays.",
    // The branch publishes its hours separately from its cocktail menu.
    windows: [
      { days: [3, 4], start: "16:00", end: "23:00" },
      { days: [5], start: "12:00", end: "00:00" },
      { days: [0], start: "12:00", end: "22:00" },
    ],
  },
];
