import type { PubOffer } from "@/lib/operatorOffers";

const cocktails = {
  title: "2-for-1 cocktails",
  terms: "All cocktails qualify. Cocktail teapots cost £18.",
};
const lager = {
  title: "£4 pints of lager",
  terms: "2-for-1 on all cocktails and £18 cocktail teapots.",
};

type Branch = Pick<PubOffer, "venueId" | "name" | "area" | "address" | "lat" | "lng" | "source" | "checkedAt"> & {
  start: string;
  end: string;
  tuesdayClose: string;
  sunday: boolean;
  lagerConfirmed: boolean;
  // Branch-only closures from its "Special opening hours".
  closed?: string[];
};

const branches: Branch[] = [
  {
    venueId: "venue-uk-n4360076798",
    name: "Simmons Bank",
    area: "Bank",
    address: "33 Cornhill, London, EC3V 3ND",
    lat: 51.5132639,
    lng: -0.0862317,
    source: "https://www.simmonsbar.co.uk/venues/bank/",
    checkedAt: "2026-12-17T19:38:41.360Z",
    start: "15:00",
    end: "20:00",
    tuesdayClose: "00:00",
    sunday: false,
    lagerConfirmed: false,
    closed: ["2026-12-24", "2026-12-26"],
  },
  {
    venueId: "venue-uk-w279088481",
    name: "Simmons Greek Street",
    area: "Greek Street",
    address: "7 Greek Street, London, W1D 4DF",
    lat: 51.5146125,
    lng: -0.131057,
    source: "https://www.simmonsbar.co.uk/venues/greek-street/",
    checkedAt: "2026-12-17T19:38:42.850Z",
    start: "15:00",
    end: "20:00",
    tuesdayClose: "23:30",
    sunday: true,
    lagerConfirmed: true,
  },
  {
    venueId: "venue-uk-n12507179079",
    name: "Simmons Holborn",
    area: "Holborn",
    address: "109 Kingsway, London, WC2B 6PP",
    lat: 51.5166094,
    lng: -0.1202744,
    source: "https://www.simmonsbar.co.uk/venues/holborn/",
    checkedAt: "2026-12-17T19:38:44.351Z",
    start: "16:00",
    end: "21:00",
    tuesdayClose: "02:00",
    sunday: false,
    lagerConfirmed: true,
    closed: ["2026-12-24"],
  },
  {
    venueId: "venue-uk-n3247084435",
    name: "Simmons Kings Cross",
    area: "Kings Cross",
    address: "32 Caledonian Road, London, N1 9DT",
    lat: 51.5318632,
    lng: -0.1206061,
    source: "https://www.simmonsbar.co.uk/venues/kings-cross/",
    checkedAt: "2026-12-17T19:38:45.857Z",
    start: "16:00",
    end: "21:00",
    tuesdayClose: "00:00",
    sunday: true,
    lagerConfirmed: true,
  },
  {
    venueId: "venue-uk-n12507179080",
    name: "Simmons Leicester Square",
    area: "Leicester Square",
    address: "28a Leicester Square, London, WC2H 7LE",
    lat: 51.5102834,
    lng: -0.1291634,
    source: "https://www.simmonsbar.co.uk/venues/leicester-square/",
    checkedAt: "2026-12-17T19:38:47.355Z",
    start: "15:00",
    end: "20:00",
    tuesdayClose: "03:00",
    sunday: true,
    lagerConfirmed: true,
  },
  {
    venueId: "venue-uk-w314760755",
    name: "Simmons Liverpool Street",
    area: "Liverpool Street",
    address: "21 Widegate Street, London, E1 7HP",
    lat: 51.5181729,
    lng: -0.0781493,
    source: "https://www.simmonsbar.co.uk/venues/liverpool-street/",
    checkedAt: "2026-12-17T19:38:48.856Z",
    start: "16:00",
    end: "21:00",
    tuesdayClose: "23:00",
    sunday: true,
    lagerConfirmed: true,
  },
  {
    venueId: "venue-uk-n11692121380",
    name: "Simmons Monument",
    area: "Monument",
    address: "35 Eastcheap, London, EC3M 1DE",
    lat: 51.510741,
    lng: -0.0837421,
    source: "https://www.simmonsbar.co.uk/venues/monument/",
    checkedAt: "2026-12-17T19:38:50.353Z",
    start: "15:00",
    end: "20:00",
    tuesdayClose: "02:00",
    sunday: true,
    lagerConfirmed: false,
  },
  {
    venueId: "venue-uk-n691719964",
    name: "Simmons Oxford Street",
    area: "Oxford Street",
    address: "203 Wardour Street, London, W1F 8ZH",
    lat: 51.5156823,
    lng: -0.13583,
    source: "https://www.simmonsbar.co.uk/venues/oxford-street/",
    checkedAt: "2026-12-17T19:38:51.857Z",
    start: "15:00",
    end: "20:00",
    tuesdayClose: "02:00",
    sunday: true,
    lagerConfirmed: true,
  },
  {
    venueId: "venue-uk-n1895129841",
    name: "Simmons Piccadilly",
    area: "Piccadilly",
    address: "4 Golden Square, London, W1F 9HT",
    lat: 51.5119972,
    lng: -0.1368571,
    source: "https://www.simmonsbar.co.uk/venues/piccadilly/",
    checkedAt: "2026-12-17T19:38:53.361Z",
    start: "15:00",
    end: "20:00",
    tuesdayClose: "00:00",
    sunday: true,
    lagerConfirmed: true,
  },
  {
    venueId: "venue-uk-w164243084",
    name: "Simmons Shoreditch",
    area: "Shoreditch",
    address: "104-108 Curtain Road, London, EC2A 3AH",
    lat: 51.5254363,
    lng: -0.0801121,
    source: "https://www.simmonsbar.co.uk/venues/shoreditch-cocktail-bar/",
    checkedAt: "2026-12-17T19:38:54.851Z",
    start: "16:00",
    end: "21:00",
    tuesdayClose: "01:00",
    sunday: true,
    lagerConfirmed: true,
  },
  {
    venueId: "venue-uk-w279570939",
    name: "Simmons Soho",
    area: "Soho",
    address: "2 Bateman Street, London, W1D 4AE",
    lat: 51.5141024,
    lng: -0.1312242,
    source: "https://www.simmonsbar.co.uk/venues/soho/",
    checkedAt: "2026-12-17T19:38:56.351Z",
    start: "15:00",
    end: "20:00",
    tuesdayClose: "23:30",
    sunday: true,
    lagerConfirmed: true,
  },
  {
    venueId: "venue-uk-w279088487",
    name: "Simmons Tottenham Court Road",
    area: "Tottenham Court Road",
    address: "17 Manette Street, London, W1D 4AS",
    lat: 51.5149254,
    lng: -0.1302768,
    source: "https://www.simmonsbar.co.uk/venues/tottenham-court-road/",
    checkedAt: "2026-12-17T19:38:57.854Z",
    start: "15:00",
    end: "20:00",
    tuesdayClose: "03:00",
    sunday: true,
    lagerConfirmed: true,
  },
];

// Saturday excludes lager. Bank and Monument also have conflicting weekday pint hours.
const happyHourPrices =
  "£3.50 each for a selected bottled beer, a 175ml house wine or a house spirit with mixer. Wine bottles £14. Prosecco bottles £20.";
const guinnessHatchVenueId = "venue-uk-w279088481";
// Every branch closes on Christmas Day. New Year's Eve after 8pm is ticketed.
const allBranchesClosed = ["2026-12-25", "2026-12-31"];

function branchOffers({ start, end, tuesdayClose, sunday, lagerConfirmed, closed = [], ...branch }: Branch): PubOffer {
  const regular = lagerConfirmed ? lager : cocktails;
  return {
    ...branch,
    town: "London",
    ...regular,
    windows: [
      { pintDeal: lagerConfirmed, days: sunday ? [1, 2, 3, 4, 5, 0] : [1, 2, 3, 4, 5], start, end, terms: `${regular.terms} ${happyHourPrices}` },
      { days: [6], start, end, ...cocktails },
      {
        days: [2],
        start: "16:00",
        end: tuesdayClose,
        title: "£18 cocktail teapots",
        terms: "Choose any cocktail teapot until close. The price covers the whole teapot.",
        source: "https://www.simmonsbar.co.uk/event/teapot-tuesdays/",
      },
    ],
    ...(branch.venueId === guinnessHatchVenueId
      ? {
          dayDeals: [
            {
              days: [0, 1, 2, 3, 4, 5, 6],
              title: "£4 Guinness pints",
              terms: "Only at the Guinness Hatch, during trading hours. Excludes Guinness 0.0.",
            },
          ],
        }
      : {}),
    exceptions: Object.fromEntries([...allBranchesClosed, ...closed].map((date) => [date, []])),
  };
}

export const simmonsOffers = branches.map(branchOffers);
