import type { PubOffer } from "@/lib/operatorOffers";

// Each participating venue supplies its own link and check time. The templates only share printed terms.
const cocktails = {
  days: [0, 1, 2, 3, 4, 5, 6],
  title: "Two-for-one cocktails and mocktails",
  terms: "All day, every day. Order two of the same eligible drink. Sharing serves are excluded.",
};
const evening13 = {
  days: [1, 2, 3, 4, 5], start: "16:00", end: "21:00", dealId: "midweek-eats",
  title: "One course and a drink for £13",
  terms: "Pre-book for the whole table. The sitting lasts two hours. Two courses and a drink cost £17. Choose a selected beer or cider, 125ml Prosecco or 175ml wine.",
};
const evening14 = {
  days: [1, 2, 3, 4, 5], start: "16:00", end: "21:00", dealId: "midweek-eats",
  title: "One course and a drink for £14",
  terms: "Pre-book for the whole table. The sitting lasts two hours. Two courses and a drink cost £18. Choose a selected beer or cider, 125ml Prosecco or 175ml wine.",
};
const evening15 = {
  days: [1, 2, 3, 4, 5], start: "16:00", end: "21:00", dealId: "midweek-eats",
  title: "One course and a drink for £15",
  terms: "Pre-book for the whole table. The sitting lasts two hours. Two courses and a drink cost £19. Choose a selected beer or cider, 125ml Prosecco or 175ml wine.",
};
const friday = {
  days: [5],
  title: "Vinuva Prosecco for £20 a bottle",
  terms: "Fridays only. Ask the bar about serving times.",
};
const happyDaily = {
  days: [0, 1, 2, 3, 4, 5, 6],
  title: "Two-for-one cocktails during happy hour",
  terms: "Ask the bar for happy-hour times and the eligible cocktails.",
};
const happySaturday = {
  days: [6], until: "18:00",
  title: "Two-for-one cocktails during Saturday happy hour",
  terms: "Saturday happy hour ends at 6pm. Ask the bar when it starts and which cocktails qualify.",
};
const happySundayToFriday = {
  days: [0, 1, 2, 3, 4, 5],
  title: "Two-for-one cocktails during happy hour",
  terms: "Ask the bar for happy-hour times and the eligible cocktails.",
};
const lunch10 = {
  days: [1, 2, 3, 4, 5], start: "12:00", end: "16:00", dealId: "weekday-lunch",
  title: "Lunch and a soft drink from £10",
  terms: "Choose a lunch dish. Add £2 for a pint of Amstel or Inch’s cider or 175ml of house wine. Add £3 for a pint of Birra Moretti or Guinness or a selected 25ml spirit and mixer.",
};
const lunch8 = {
  days: [1, 2, 3, 4, 5], start: "12:00", end: "16:00", dealId: "weekday-lunch",
  title: "Lunch and a soft drink from £8",
  terms: "Choose a lunch dish. Add £2 for a pint of Amstel or Inch’s cider or 175ml of house wine. Add £3 for a pint of Birra Moretti or Guinness or a selected 25ml spirit and mixer.",
};
const lunch9 = {
  days: [1, 2, 3, 4, 5], start: "12:00", end: "16:00", dealId: "weekday-lunch",
  title: "Lunch and a soft drink from £9",
  terms: "Choose a lunch dish. Add £2 for a pint of Amstel or Inch’s cider or 175ml of house wine. Add £3 for a pint of Birra Moretti or Guinness or a selected 25ml spirit and mixer.",
};
const midweekMargaritas = {
  days: [1, 2, 3, 4],
  title: "Midweek margaritas for £5",
  terms: "Ask the bar which margaritas qualify and when the offer runs.",
};
const pints395 = {
  days: [1, 2, 3, 4],
  title: "Selected pints for £3.95",
  terms: "All day Monday to Thursday. A glass of wine costs £4.25 and a bottle of Corona costs £2.95. Check which drinks qualify.",
};
const pints395Mixr = {
  days: [1, 2, 3, 4],
  title: "Selected pints for £3.95",
  terms: "Use the MiXR app. All day Monday to Thursday. A glass of wine costs £4.25 and a bottle of Corona costs £2.95. Check which drinks qualify.",
};
const pints445 = {
  days: [1, 2, 3, 4],
  title: "Selected pints for £4.45",
  terms: "All day Monday to Thursday. A glass of wine costs £4.75 and a bottle of Corona costs £3.45. Check which drinks qualify.",
};
const pints445Mixr = {
  days: [1, 2, 3, 4],
  title: "Selected pints for £4.45",
  terms: "Use the MiXR app. All day Monday to Thursday. A glass of wine costs £4.75 and a bottle of Corona costs £3.45. Check which drinks qualify.",
};
const pints495 = {
  days: [1, 2, 3, 4],
  title: "Selected pints for £4.95",
  terms: "All day Monday to Thursday. A glass of wine costs £5.25 and a bottle of Corona costs £3.95. Check which drinks qualify.",
};
const pints495Mixr = {
  days: [1, 2, 3, 4],
  title: "Selected pints for £4.95",
  terms: "Use the MiXR app. All day Monday to Thursday. A glass of wine costs £5.25 and a bottle of Corona costs £3.95. Check which drinks qualify.",
};
const pints545 = {
  days: [1, 2, 3, 4],
  title: "Selected pints for £5.45",
  terms: "All day Monday to Thursday. A glass of wine costs £5.75 and a bottle of Corona costs £4.45. Check which drinks qualify.",
};
const pubLunch850 = {
  days: [1, 2, 3, 4, 5], start: "12:00", end: "16:00", dealId: "weekday-lunch",
  title: "Lunch and a soft drink for £8.50",
  terms: "Choose a listed lunch dish and soft drink. Add £2.50 for a selected beer, cider, 175ml wine or energy drink.",
};
const pubLunch950 = {
  days: [1, 2, 3, 4, 5], start: "12:00", end: "16:00", dealId: "weekday-lunch",
  title: "Lunch and a soft drink for £9.50",
  terms: "Choose a listed lunch dish and soft drink. Add £2.50 for a selected beer, cider, 175ml wine or energy drink.",
};
const saturdayMargaritas = {
  days: [6],
  title: "Spicy Saturdays · margaritas for £7",
  terms: "Ask the bar which margaritas qualify and when the offer runs.",
};
const social = {
  days: [0, 1, 2, 3, 4, 5, 6],
  title: "Two-for-one cocktails",
  terms: "Every day. Ask which cocktails qualify and when the offer runs.",
};

type Schedule = Pick<PubOffer, "windows" | "dayDeals">;

// These venues already have offers. Preserve the older dates, holiday exceptions and existing links.
const supplements: Record<string, Schedule> = {
  "venue-1le6bdi": {
    windows: [
      { ...lunch10, source: "https://www.slugandlettuce.co.uk/bars/richmond/menus", checkedAt: "2026-12-28T11:48:44.139Z" },
    ],
  },
  "venue-bri-9c4bsj": {
    windows: [],
    dayDeals: [
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/bristol-harbourside/menus", checkedAt: "2026-12-28T11:48:35.623Z" },
    ],
  },
  "venue-uk-n1102606982": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/cardiff-the-friary/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:44:54.553Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/cardiff-the-friary/offers/midweek-eats", checkedAt: "2026-12-28T11:44:57.116Z" },
    ],
    dayDeals: [
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/cardiff-the-friary/offers/prosecco", checkedAt: "2026-12-28T11:44:59.473Z" },
    ],
  },
  "venue-uk-n1455197867": {
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/quayside-newcastle/menus", checkedAt: "2026-12-27T01:14:56.000Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/quayside-newcastle/offers/midweek-eats", checkedAt: "2026-12-28T11:44:35.895Z" },
    ],
    dayDeals: [
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/quayside-newcastle/offers/prosecco", checkedAt: "2026-12-28T11:44:38.255Z" },
    ],
  },
  "venue-uk-n2204450688": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/cornerhouse-nottingham/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:28:39.367Z" },
    ],
    dayDeals: [
      { ...pints445Mixr, source: "https://www.slugandlettuce.co.uk/bars/cornerhouse-nottingham/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:28:36.722Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/cornerhouse-nottingham/offers/prosecco", checkedAt: "2026-12-28T11:28:43.830Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/cornerhouse-nottingham/menus", checkedAt: "2026-12-28T11:28:34.329Z" },
    ],
  },
  "venue-uk-n320648765": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/oxford/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:44:45.565Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/oxford/offers/midweek-eats", checkedAt: "2026-12-28T11:44:47.646Z" },
    ],
  },
  "venue-uk-n339923503": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/leeds-park-row/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:30:27.204Z" },
    ],
    dayDeals: [
      { ...pints495, source: "https://www.slugandlettuce.co.uk/bars/leeds-park-row/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:30:25.070Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/leeds-park-row/offers/prosecco", checkedAt: "2026-12-28T11:30:32.129Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/leeds-park-row/menus", checkedAt: "2026-12-28T11:30:22.578Z" },
    ],
  },
  "venue-uk-n352650635": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/birmingham/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:27:18.829Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/birmingham/offers/midweek-eats", checkedAt: "2026-12-28T11:27:21.820Z" },
    ],
    dayDeals: [
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/birmingham/offers/prosecco", checkedAt: "2026-12-28T11:27:24.317Z" },
    ],
  },
  "venue-uk-n376042680": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/york-riverside/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:33:50.478Z" },
    ],
    dayDeals: [
      { ...pints495Mixr, source: "https://www.slugandlettuce.co.uk/bars/york-riverside/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:33:47.897Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/york-riverside/offers/prosecco", checkedAt: "2026-12-28T11:33:54.913Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/york-riverside/menus", checkedAt: "2026-12-28T11:33:45.404Z" },
    ],
  },
  "venue-uk-n5136932293": {
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/new-street-birmingham/offers", checkedAt: "2026-12-28T11:40:46.911Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/new-street-birmingham/offers", checkedAt: "2026-12-28T11:40:46.911Z" },
    ],
  },
  "venue-uk-n5189330308": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/manchester-piccadilly/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:45:19.583Z" },
    ],
    dayDeals: [
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/manchester-piccadilly/offers/prosecco", checkedAt: "2026-12-28T11:45:24.641Z" },
    ],
  },
  "venue-uk-n5426645563": {
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/greek-street-soho/offers", checkedAt: "2026-12-28T11:39:58.820Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/greek-street-soho/offers", checkedAt: "2026-12-28T11:39:58.820Z" },
    ],
  },
  "venue-uk-n592642006": {
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/monument/offers", checkedAt: "2026-12-28T11:44:52.483Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/monument/offers", checkedAt: "2026-12-28T11:44:52.483Z" },
    ],
  },
  "venue-uk-n5962040315": {
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/newcastle/offers", checkedAt: "2026-12-28T11:40:56.201Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/newcastle/offers", checkedAt: "2026-12-28T11:40:56.201Z" },
    ],
  },
  "venue-uk-n6403547772": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/chester/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:28:09.977Z" },
    ],
    dayDeals: [
      { ...pints495, source: "https://www.slugandlettuce.co.uk/bars/chester/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:28:07.942Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/chester/offers/prosecco", checkedAt: "2026-12-28T11:28:14.404Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/chester/menus", checkedAt: "2026-12-28T11:28:00.434Z" },
    ],
  },
  "venue-uk-n9649091409": {
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/manchester/offers", checkedAt: "2026-12-28T11:40:37.540Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/manchester/offers", checkedAt: "2026-12-28T11:40:37.540Z" },
    ],
  },
  "venue-uk-w127564023": {
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/derby/menus", checkedAt: "2026-12-28T11:28:56.012Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/derby/offers/midweek-eats", checkedAt: "2026-12-28T11:29:00.575Z" },
    ],
    dayDeals: [
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/derby/offers/prosecco", checkedAt: "2026-12-28T11:29:02.639Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/derby/menus", checkedAt: "2026-12-28T11:28:56.012Z" },
    ],
  },
  "venue-uk-w165349803": {
    windows: [],
    dayDeals: [
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/central-newcastle/menus", checkedAt: "2026-12-28T11:48:39.905Z" },
    ],
  },
  "venue-uk-w337860710": {
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/leeds-boar-lane/offers", checkedAt: "2026-12-28T11:40:14.481Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/leeds-boar-lane/offers", checkedAt: "2026-12-28T11:40:14.481Z" },
    ],
  },
  "venue-uk-w337860727": {
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/leeds-boar-lane/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:30:11.522Z" },
    ],
    dayDeals: [
      { ...pints495Mixr, source: "https://www.slugandlettuce.co.uk/bars/leeds-boar-lane/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:30:09.516Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/leeds-boar-lane/offers/prosecco", checkedAt: "2026-12-28T11:30:16.337Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/leeds-boar-lane/menus", checkedAt: "2026-12-28T11:30:07.132Z" },
    ],
  },
  "venue-uk-w358516297": {
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/southampton/menus", checkedAt: "2026-12-27T01:15:59.856Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/southampton/offers/midweek-eats", checkedAt: "2026-12-28T11:45:08.386Z" },
    ],
    dayDeals: [
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/southampton/offers/prosecco", checkedAt: "2026-12-28T11:45:10.482Z" },
    ],
  },
};

export function appendDecemberVenueOffers(pub: PubOffer): PubOffer {
  const more = supplements[pub.venueId];
  if (!more) return pub;
  return {
    ...pub,
    windows: [...pub.windows, ...more.windows],
    ...(more.dayDeals && { dayDeals: [...(pub.dayDeals ?? []), ...more.dayDeals] }),
  };
}

export const decemberVenueOffers: PubOffer[] = [
  {
    venueId: "venue-uk-n1436288414", name: "Slug & Lettuce Bournemouth",
    area: "Bournemouth", town: "Bournemouth",
    address: "12 Richmond Hill, Bournemouth, Dorset, BH2 6HT",
    lat: 50.72073, lng: -1.8794,
    title: "Two-for-one cocktails and mocktails",
    terms: "All day, every day. Order two of the same eligible cocktail or mocktail. Sharing serves are excluded.",
    source: "https://www.slugandlettuce.co.uk/bars/bournemouth-the-square/menus", checkedAt: "2026-12-28T11:42:15.644Z",
    windows: [],
    dayDeals: [
      { days: [0, 1, 2, 3, 4, 5, 6] },
      {
        days: [1, 2, 3, 4], title: "Bottled Corona for £3.45",
        terms: "Use the MiXR app all day Monday to Thursday. The offer also lists £4.45 for a pint and £4.75 for a glass of wine. Ask which drinks qualify.",
        source: "https://www.slugandlettuce.co.uk/bars/bournemouth-the-square/offers/beer-and-wine-offers",
        checkedAt: "2026-12-28T11:42:18.520Z",
      },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/bournemouth-the-square/offers/prosecco", checkedAt: "2026-12-28T11:42:25.968Z" },
    ],
  },
  {
    venueId: "venue-glw-15hq6s", name: "Walkabout Glasgow",
    area: "Glasgow", town: "Glasgow",
    address: "128 Renfield St, Glasgow, Glasgow City, G2 3AL",
    lat: 55.8650727, lng: -4.2551325,
    title: pubLunch950.title, terms: pubLunch950.terms,
    source: "https://www.walkaboutbars.co.uk/bars/glasgow/menus", checkedAt: "2026-12-28T11:48:31.289Z",
    windows: [
      { ...pubLunch950, source: "https://www.walkaboutbars.co.uk/bars/glasgow/menus", checkedAt: "2026-12-28T11:48:31.289Z" },
    ],
  },
  {
    venueId: "venue-mn77vs", name: "Slug & Lettuce O2",
    area: "Greenwich", town: "London",
    address: "1-34 Entertainment Avenue, Greenwich, Greater London, SE10 0DY",
    lat: 51.5026574, lng: 0.0043661,
    title: lunch10.title, terms: lunch10.terms,
    source: "https://www.slugandlettuce.co.uk/bars/o2-arena-london/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:31:42.690Z",
    windows: [
      { ...lunch10, source: "https://www.slugandlettuce.co.uk/bars/o2-arena-london/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:31:42.690Z" },
      { ...evening15, source: "https://www.slugandlettuce.co.uk/bars/o2-arena-london/offers/midweek-eats", checkedAt: "2026-12-28T11:31:45.527Z" },
    ],
    dayDeals: [
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/o2-arena-london/offers/prosecco", checkedAt: "2026-12-28T11:31:47.993Z" },
    ],
  },
  {
    venueId: "venue-uk-n10221504439", name: "Be At One Cardiff",
    area: "Cardiff", town: "Cardiff",
    address: "60-62 St Mary Street, Cardiff, Cardiff, CF10 1FE",
    lat: 51.47707, lng: -3.17673,
    title: midweekMargaritas.title, terms: midweekMargaritas.terms,
    source: "https://www.beatone.co.uk/bars/cardiff/offers", checkedAt: "2026-12-28T11:39:39.480Z",
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/cardiff/offers", checkedAt: "2026-12-28T11:39:39.480Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/cardiff/offers", checkedAt: "2026-12-28T11:39:39.480Z" },
      { ...happySundayToFriday, source: "https://www.beatone.co.uk/bars/cardiff", checkedAt: "2026-12-28T11:39:34.420Z" },
      { ...happySaturday, source: "https://www.beatone.co.uk/bars/cardiff", checkedAt: "2026-12-28T11:39:34.420Z" },
    ],
  },
  {
    venueId: "venue-uk-n10860475232", name: "Be At One Brighton",
    area: "Brighton", town: "Brighton",
    address: "5 Castle Square, Brighton, East Sussex, BN1 1EG",
    lat: 50.82144, lng: -0.13834,
    title: midweekMargaritas.title, terms: midweekMargaritas.terms,
    source: "https://www.beatone.co.uk/bars/brighton/offers", checkedAt: "2026-12-28T11:39:29.762Z",
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/brighton/offers", checkedAt: "2026-12-28T11:39:29.762Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/brighton/offers", checkedAt: "2026-12-28T11:39:29.762Z" },
      { ...happySundayToFriday, source: "https://www.beatone.co.uk/bars/brighton", checkedAt: "2026-12-28T11:39:24.776Z" },
      { ...happySaturday, source: "https://www.beatone.co.uk/bars/brighton", checkedAt: "2026-12-28T11:39:24.776Z" },
    ],
  },
  {
    venueId: "venue-uk-n1104655384", name: "Be At One Nottingham",
    area: "Nottingham", town: "Nottingham",
    address: "Basement, Imperial Buildings, Victoria Street, Nottingham, Nottinghamshire, NG1 2EX",
    lat: 52.95322, lng: -1.14585,
    title: midweekMargaritas.title, terms: midweekMargaritas.terms,
    source: "https://www.beatone.co.uk/bars/nottingham/offers", checkedAt: "2026-12-28T11:41:13.195Z",
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/nottingham/offers", checkedAt: "2026-12-28T11:41:13.195Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/nottingham/offers", checkedAt: "2026-12-28T11:41:13.195Z" },
      { ...happySundayToFriday, source: "https://www.beatone.co.uk/bars/nottingham", checkedAt: "2026-12-28T11:41:08.125Z" },
      { ...happySaturday, source: "https://www.beatone.co.uk/bars/nottingham", checkedAt: "2026-12-28T11:41:08.125Z" },
    ],
  },
  {
    venueId: "venue-uk-n12318859104", name: "Slug & Lettuce Milton Keynes The Hub",
    area: "The Hub", town: "Milton Keynes",
    address: "Manhattan House, Milton Keynes, Buckinghamshire, MK9 2BQ",
    lat: 52.03805, lng: -0.76412,
    title: lunch9.title, terms: lunch9.terms,
    source: "https://www.slugandlettuce.co.uk/bars/hub-milton-keynes/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:29:55.804Z",
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/hub-milton-keynes/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:29:55.804Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/hub-milton-keynes/offers/midweek-eats", checkedAt: "2026-12-28T11:29:58.372Z" },
    ],
    dayDeals: [
      { ...pints445, source: "https://www.slugandlettuce.co.uk/bars/hub-milton-keynes/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:29:53.701Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/hub-milton-keynes/offers/prosecco", checkedAt: "2026-12-28T11:30:00.838Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/hub-milton-keynes/menus", checkedAt: "2026-12-28T11:29:48.777Z" },
    ],
  },
  {
    venueId: "venue-uk-n1297627024", name: "Slug & Lettuce Portsmouth",
    area: "Portsmouth", town: "Portsmouth",
    address: "R07 Gunwharf Quays, Portsmouth, Hampshire, PO1 3TR",
    lat: 50.79527, lng: -1.10738,
    title: friday.title, terms: friday.terms,
    source: "https://www.slugandlettuce.co.uk/bars/portsmouth/offers/prosecco", checkedAt: "2026-12-28T11:31:59.119Z",
    windows: [],
    dayDeals: [
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/portsmouth/offers/prosecco", checkedAt: "2026-12-28T11:31:59.119Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/portsmouth/menus", checkedAt: "2026-12-28T11:31:56.708Z" },
    ],
  },
  {
    venueId: "venue-uk-n14346321735", name: "Station Master Marylebone",
    area: "Marylebone", town: "London",
    address: "Melcombe Place, Camden, Greater London, NW1 6JJ",
    lat: 51.52248, lng: -0.16388,
    title: pubLunch850.title, terms: pubLunch850.terms,
    source: "https://www.socialpubandkitchen.co.uk/pubs/station-master-marylebone/menus", checkedAt: "2026-12-28T11:51:56.478Z",
    windows: [
      { ...pubLunch850, source: "https://www.socialpubandkitchen.co.uk/pubs/station-master-marylebone/menus", checkedAt: "2026-12-28T11:51:56.478Z" },
    ],
    dayDeals: [
      { ...social, source: "https://www.socialpubandkitchen.co.uk/pubs/station-master-marylebone/menus", checkedAt: "2026-12-28T11:51:56.478Z" },
    ],
  },
  {
    venueId: "venue-uk-n1734633727", name: "Slug & Lettuce Spinningfields",
    area: "Spinningfields", town: "Salford",
    address: "Unit 5 Block A Irwell Square, Salford, Greater Manchester, M3 3AN",
    lat: 53.48046, lng: -2.25497,
    title: lunch8.title, terms: lunch8.terms,
    source: "https://www.slugandlettuce.co.uk/bars/manchester-spinningfields/menus", checkedAt: "2026-12-28T11:30:52.996Z",
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/manchester-spinningfields/menus", checkedAt: "2026-12-28T11:30:52.996Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/manchester-spinningfields/offers/midweek-eats", checkedAt: "2026-12-28T11:30:57.983Z" },
    ],
    dayDeals: [
      { ...pints445, source: "https://www.slugandlettuce.co.uk/bars/manchester-spinningfields/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:30:55.027Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/manchester-spinningfields/offers/prosecco", checkedAt: "2026-12-28T11:31:00.614Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/manchester-spinningfields/menus", checkedAt: "2026-12-28T11:30:52.996Z" },
    ],
  },
  {
    venueId: "venue-uk-n1822735069", name: "Be At One Norwich",
    area: "Norwich", town: "Norwich",
    address: "23 Bank Plain, Norwich, Norfolk, NR2 4SF",
    lat: 52.62957, lng: 1.29811,
    title: midweekMargaritas.title, terms: midweekMargaritas.terms,
    source: "https://www.beatone.co.uk/bars/norwich/offers", checkedAt: "2026-12-28T11:41:05.808Z",
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/norwich/offers", checkedAt: "2026-12-28T11:41:05.808Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/norwich/offers", checkedAt: "2026-12-28T11:41:05.808Z" },
      { ...happySundayToFriday, source: "https://www.beatone.co.uk/bars/norwich", checkedAt: "2026-12-28T11:41:00.925Z" },
      { ...happySaturday, source: "https://www.beatone.co.uk/bars/norwich", checkedAt: "2026-12-28T11:41:00.925Z" },
    ],
  },
  {
    venueId: "venue-uk-n1901459100", name: "Be At One Milton Keynes",
    area: "Milton Keynes", town: "Milton Keynes",
    address: "25 Mortimer Square, Milton Keynes, Buckinghamshire, MK9 2FB",
    lat: 52.03797, lng: -0.7636,
    title: midweekMargaritas.title, terms: midweekMargaritas.terms,
    source: "https://www.beatone.co.uk/bars/milton-keynes/offers", checkedAt: "2026-12-28T11:44:43.335Z",
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/milton-keynes/offers", checkedAt: "2026-12-28T11:44:43.335Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/milton-keynes/offers", checkedAt: "2026-12-28T11:44:43.335Z" },
      { ...happyDaily, source: "https://www.beatone.co.uk/bars/milton-keynes/offers", checkedAt: "2026-12-28T11:44:43.335Z" },
    ],
  },
  {
    venueId: "venue-uk-n210885932", name: "Slug & Lettuce Nottingham Market Sq",
    area: "Old Market Square", town: "Nottingham",
    address: "49 Long Row, Nottingham, Nottinghamshire, NG1 6JB",
    lat: 52.95383, lng: -1.15159,
    title: evening14.title, terms: evening14.terms,
    source: "https://www.slugandlettuce.co.uk/bars/market-square-nottingham/offers/midweek-eats", checkedAt: "2026-12-28T11:31:13.752Z",
    windows: [
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/market-square-nottingham/offers/midweek-eats", checkedAt: "2026-12-28T11:31:13.752Z" },
    ],
    dayDeals: [
      { ...pints445, source: "https://www.slugandlettuce.co.uk/bars/market-square-nottingham/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:31:09.519Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/market-square-nottingham/offers/prosecco", checkedAt: "2026-12-28T11:31:16.335Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/market-square-nottingham/menus", checkedAt: "2026-12-28T11:31:06.897Z" },
    ],
  },
  {
    venueId: "venue-uk-n268980212", name: "Slug & Lettuce Didsbury",
    area: "Didsbury", town: "Manchester",
    address: "651 Wilmslow Road, Manchester, Greater Manchester, M20 6QZ",
    lat: 53.4191, lng: -2.23158,
    title: lunch9.title, terms: lunch9.terms,
    source: "https://www.slugandlettuce.co.uk/bars/didsbury/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:29:13.650Z",
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/didsbury/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:29:13.650Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/didsbury/offers/midweek-eats", checkedAt: "2026-12-28T11:29:15.747Z" },
    ],
    dayDeals: [
      { ...pints445, source: "https://www.slugandlettuce.co.uk/bars/didsbury/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:29:11.626Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/didsbury/offers/prosecco", checkedAt: "2026-12-28T11:29:17.845Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/didsbury/menus", checkedAt: "2026-12-28T11:29:08.932Z" },
    ],
  },
  {
    venueId: "venue-uk-n2941137351", name: "Slug & Lettuce Riverside Reading",
    area: "Riverside", town: "Reading",
    address: "Unit 12, Riverside Level, The Oracle Centre, Reading, Berkshire, RG1 2AG",
    lat: 51.45352, lng: -0.97069,
    title: lunch9.title, terms: lunch9.terms,
    source: "https://www.slugandlettuce.co.uk/bars/riverside-reading/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:32:29.891Z",
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/riverside-reading/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:32:29.891Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/riverside-reading/offers/midweek-eats", checkedAt: "2026-12-28T11:32:32.360Z" },
    ],
    dayDeals: [
      { ...pints495Mixr, source: "https://www.slugandlettuce.co.uk/bars/riverside-reading/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:32:27.811Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/riverside-reading/menus", checkedAt: "2026-12-28T11:32:25.704Z" },
    ],
  },
  {
    venueId: "venue-uk-n3383520783", name: "Be At One Chelmsford",
    area: "Chelmsford", town: "Chelmsford",
    address: "219 Moulsham Street, Chelmsford, Essex, CM2 0LR",
    lat: 51.7309, lng: 0.47381,
    title: midweekMargaritas.title, terms: midweekMargaritas.terms,
    source: "https://www.beatone.co.uk/bars/chelmsford/offers", checkedAt: "2026-12-28T11:39:48.808Z",
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/chelmsford/offers", checkedAt: "2026-12-28T11:39:48.808Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/chelmsford/offers", checkedAt: "2026-12-28T11:39:48.808Z" },
      { ...happySundayToFriday, source: "https://www.beatone.co.uk/bars/chelmsford", checkedAt: "2026-12-28T11:39:43.996Z" },
      { ...happySaturday, source: "https://www.beatone.co.uk/bars/chelmsford", checkedAt: "2026-12-28T11:39:43.996Z" },
    ],
  },
  {
    venueId: "venue-uk-n343642162", name: "Slug & Lettuce Solihull",
    area: "Solihull", town: "Solihull",
    address: "22 Mill Lane Arcade, Solihull, West Midlands, B91 3HT",
    lat: 52.41133, lng: -1.77876,
    title: lunch9.title, terms: lunch9.terms,
    source: "https://www.slugandlettuce.co.uk/bars/solihull/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:48:14.219Z",
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/solihull/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:48:14.219Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/solihull/offers/midweek-eats", checkedAt: "2026-12-28T11:48:16.361Z" },
    ],
    dayDeals: [
      { ...pints445, source: "https://www.slugandlettuce.co.uk/bars/solihull/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:48:12.177Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/solihull/offers/prosecco", checkedAt: "2026-12-28T11:48:18.375Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/solihull/menus", checkedAt: "2026-12-28T11:48:09.794Z" },
    ],
  },
  {
    venueId: "venue-uk-n369119286", name: "Slug & Lettuce St Mary Axe",
    area: "City of London", town: "London",
    address: "25 St Mary Axe, London, City of London, EC3A 8AA",
    lat: 51.51479, lng: -0.08095,
    title: lunch9.title, terms: lunch9.terms,
    source: "https://www.slugandlettuce.co.uk/bars/st-mary-axe/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:33:00.811Z",
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/st-mary-axe/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:33:00.811Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/st-mary-axe/offers/midweek-eats", checkedAt: "2026-12-28T11:33:05.914Z" },
    ],
    dayDeals: [
      { ...pints545, source: "https://www.slugandlettuce.co.uk/bars/st-mary-axe/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:32:58.727Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/st-mary-axe/offers/prosecco", checkedAt: "2026-12-28T11:33:08.533Z" },
    ],
  },
  {
    venueId: "venue-uk-n4020693773", name: "Be At One Bath",
    area: "Bath", town: "Bath",
    address: "Unit V6 The Vaults, 11 Brunel Square, Bath, Somerset, BA1 1SX",
    lat: 51.37745, lng: -2.35764,
    title: midweekMargaritas.title, terms: midweekMargaritas.terms,
    source: "https://www.beatone.co.uk/bars/bath/offers", checkedAt: "2026-12-28T11:26:52.217Z",
    windows: [],
    dayDeals: [
      { ...midweekMargaritas, source: "https://www.beatone.co.uk/bars/bath/offers", checkedAt: "2026-12-28T11:26:52.217Z" },
      { ...saturdayMargaritas, source: "https://www.beatone.co.uk/bars/bath/offers", checkedAt: "2026-12-28T11:26:52.217Z" },
      { ...happySundayToFriday, source: "https://www.beatone.co.uk/bars/bath", checkedAt: "2026-12-28T11:26:47.086Z" },
      { ...happySaturday, source: "https://www.beatone.co.uk/bars/bath", checkedAt: "2026-12-28T11:26:47.086Z" },
    ],
  },
  {
    venueId: "venue-uk-n4699417875", name: "Slug & Lettuce Preston",
    area: "Preston", town: "Preston",
    address: "144-146 Church Street, Preston, Lancashire, PR1 3AB",
    lat: 53.75834, lng: -2.69744,
    title: lunch8.title, terms: lunch8.terms,
    source: "https://www.slugandlettuce.co.uk/bars/preston/menus", checkedAt: "2026-12-28T11:32:05.225Z",
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/preston/menus", checkedAt: "2026-12-28T11:32:05.225Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/preston/offers/midweek-eats", checkedAt: "2026-12-28T11:32:17.202Z" },
    ],
    dayDeals: [
      { ...pints395, source: "https://www.slugandlettuce.co.uk/bars/preston/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:32:14.548Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/preston/offers/prosecco", checkedAt: "2026-12-28T11:32:19.255Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/preston/menus", checkedAt: "2026-12-28T11:32:05.225Z" },
    ],
  },
  {
    venueId: "venue-uk-n9247222295", name: "Slug & Lettuce Plymouth",
    area: "Plymouth", town: "Plymouth",
    address: "19 Princess Street, Plymouth, Devon, PL1 2EU",
    lat: 50.36865, lng: -4.14199,
    title: lunch8.title, terms: lunch8.terms,
    source: "https://www.slugandlettuce.co.uk/bars/plymouth/menus", checkedAt: "2026-12-28T11:47:52.659Z",
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/plymouth/menus", checkedAt: "2026-12-28T11:47:52.659Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/plymouth/offers/midweek-eats", checkedAt: "2026-12-28T11:48:01.512Z" },
    ],
    dayDeals: [
      { ...pints445Mixr, source: "https://www.slugandlettuce.co.uk/bars/plymouth/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:47:58.798Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/plymouth/offers/prosecco", checkedAt: "2026-12-28T11:48:03.668Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/plymouth/menus", checkedAt: "2026-12-28T11:47:52.659Z" },
    ],
  },
  {
    venueId: "venue-uk-w1056111786", name: "Slug & Lettuce Sheffield",
    area: "Sheffield", town: "Sheffield",
    address: "18 Holly Street, Sheffield, South Yorkshire, S1 2GT",
    lat: 53.3814, lng: -1.47309,
    title: lunch8.title, terms: lunch8.terms,
    source: "https://www.slugandlettuce.co.uk/bars/sheffield/menus", checkedAt: "2026-12-28T11:32:38.650Z",
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/sheffield/menus", checkedAt: "2026-12-28T11:32:38.650Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/sheffield/offers/midweek-eats", checkedAt: "2026-12-28T11:32:43.657Z" },
    ],
    dayDeals: [
      { ...pints495Mixr, source: "https://www.slugandlettuce.co.uk/bars/sheffield/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:32:41.070Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/sheffield/offers/prosecco", checkedAt: "2026-12-28T11:32:45.705Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/sheffield/menus", checkedAt: "2026-12-28T11:32:38.650Z" },
    ],
  },
  {
    venueId: "venue-uk-w118488985", name: "Slug & Lettuce Wolverhampton",
    area: "Wolverhampton", town: "Wolverhampton",
    address: "34 Queens Square, Wolverhampton, West Midlands, WV1 1TL",
    lat: 52.58604, lng: -2.12937,
    title: lunch9.title, terms: lunch9.terms,
    source: "https://www.slugandlettuce.co.uk/bars/wolverhampton/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:33:30.030Z",
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/wolverhampton/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:33:30.030Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/wolverhampton/offers/midweek-eats", checkedAt: "2026-12-28T11:33:32.480Z" },
    ],
    dayDeals: [
      { ...pints395, source: "https://www.slugandlettuce.co.uk/bars/wolverhampton/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:33:27.408Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/wolverhampton/offers/prosecco", checkedAt: "2026-12-28T11:33:34.875Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/wolverhampton/menus", checkedAt: "2026-12-28T11:33:25.352Z" },
    ],
  },
  {
    venueId: "venue-uk-w183474167", name: "Slug & Lettuce Bath",
    area: "Bath", town: "Bath",
    address: "5-6 Edgar Buildings George Street, Bath, Somerset, BA1 2EE",
    lat: 51.38518, lng: -2.36206,
    title: lunch9.title, terms: lunch9.terms,
    source: "https://www.slugandlettuce.co.uk/bars/bath/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:26:37.729Z",
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/bath/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:26:37.729Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/bath/offers/midweek-eats", checkedAt: "2026-12-28T11:26:40.225Z" },
    ],
    dayDeals: [
      { ...pints445Mixr, source: "https://www.slugandlettuce.co.uk/bars/bath/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:26:35.339Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/bath/offers/prosecco", checkedAt: "2026-12-28T11:26:42.269Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/bath/menus", checkedAt: "2026-12-28T11:26:27.981Z" },
    ],
  },
  {
    venueId: "venue-uk-w253676694", name: "Slug & Lettuce Durham",
    area: "Durham", town: "Durham",
    address: "Unit 7 Walkergate, Durham, County Durham, DH1 1SQ",
    lat: 54.77869, lng: -1.57527,
    title: lunch8.title, terms: lunch8.terms,
    source: "https://www.slugandlettuce.co.uk/bars/durham/menus", checkedAt: "2026-12-28T11:29:27.957Z",
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/durham/menus", checkedAt: "2026-12-28T11:29:27.957Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/durham/offers/midweek-eats", checkedAt: "2026-12-28T11:29:32.200Z" },
    ],
    dayDeals: [
      { ...pints445, source: "https://www.slugandlettuce.co.uk/bars/durham/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:29:30.078Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/durham/offers/prosecco", checkedAt: "2026-12-28T11:29:34.240Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/durham/menus", checkedAt: "2026-12-28T11:29:27.957Z" },
    ],
  },
  {
    venueId: "venue-uk-w302819547", name: "Slug & Lettuce Newbury",
    area: "Newbury", town: "Newbury",
    address: "1-3 Wharf Street, Newbury, Berkshire, RG14 5AN",
    lat: 51.40132, lng: -1.32292,
    title: lunch8.title, terms: lunch8.terms,
    source: "https://www.slugandlettuce.co.uk/bars/newbury/menus", checkedAt: "2026-12-28T11:31:22.629Z",
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/newbury/menus", checkedAt: "2026-12-28T11:31:22.629Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/newbury/offers/midweek-eats", checkedAt: "2026-12-28T11:31:27.112Z" },
    ],
    dayDeals: [
      { ...pints445, source: "https://www.slugandlettuce.co.uk/bars/newbury/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:31:24.723Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/newbury/offers/prosecco", checkedAt: "2026-12-28T11:31:29.102Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/newbury/menus", checkedAt: "2026-12-28T11:31:22.629Z" },
    ],
  },
  {
    venueId: "venue-uk-w332254759", name: "Slug & Lettuce Colchester",
    area: "Colchester", town: "Colchester",
    address: "111 High Street, Colchester, Essex, CO1 1TB",
    lat: 51.88995, lng: 0.90166,
    title: lunch8.title, terms: lunch8.terms,
    source: "https://www.slugandlettuce.co.uk/bars/colchester/menus", checkedAt: "2026-12-28T11:28:20.698Z",
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/colchester/menus", checkedAt: "2026-12-28T11:28:20.698Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/colchester/offers/midweek-eats", checkedAt: "2026-12-28T11:28:25.968Z" },
    ],
    dayDeals: [
      { ...pints445, source: "https://www.slugandlettuce.co.uk/bars/colchester/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:28:23.019Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/colchester/offers/prosecco", checkedAt: "2026-12-28T11:28:28.039Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/colchester/menus", checkedAt: "2026-12-28T11:28:20.698Z" },
    ],
  },
  {
    venueId: "venue-uk-w741697109", name: "Slug & Lettuce Lincoln",
    area: "Lincoln", town: "Lincoln",
    address: "274-277 High Street, Lincoln, Lincolnshire, LN2 1JG",
    lat: 53.23103, lng: -0.53951,
    title: lunch9.title, terms: lunch9.terms,
    source: "https://www.slugandlettuce.co.uk/bars/lincoln/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:30:42.417Z",
    windows: [
      { ...lunch9, source: "https://www.slugandlettuce.co.uk/bars/lincoln/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:30:42.417Z" },
      { ...evening14, source: "https://www.slugandlettuce.co.uk/bars/lincoln/offers/midweek-eats", checkedAt: "2026-12-28T11:30:44.478Z" },
    ],
    dayDeals: [
      { ...pints395Mixr, source: "https://www.slugandlettuce.co.uk/bars/lincoln/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:30:40.337Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/lincoln/offers/prosecco", checkedAt: "2026-12-28T11:30:46.628Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/lincoln/menus", checkedAt: "2026-12-28T11:30:38.170Z" },
    ],
  },
  {
    venueId: "venue-uk-w90494407", name: "Slug & Lettuce Chelmsford",
    area: "Chelmsford", town: "Chelmsford",
    address: "1-5 Annonay Walk Chelmsford, Chelmsford, Essex, CM2 6FL",
    lat: 51.73233, lng: 0.47676,
    title: lunch8.title, terms: lunch8.terms,
    source: "https://www.slugandlettuce.co.uk/bars/chelmsford/menus", checkedAt: "2026-12-28T11:27:39.279Z",
    windows: [
      { ...lunch8, source: "https://www.slugandlettuce.co.uk/bars/chelmsford/menus", checkedAt: "2026-12-28T11:27:39.279Z" },
      { ...evening13, source: "https://www.slugandlettuce.co.uk/bars/chelmsford/offers/midweek-eats", checkedAt: "2026-12-28T11:27:52.009Z" },
    ],
    dayDeals: [
      { ...pints445Mixr, source: "https://www.slugandlettuce.co.uk/bars/chelmsford/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:27:49.499Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/chelmsford/offers/prosecco", checkedAt: "2026-12-28T11:27:54.148Z" },
      { ...cocktails, source: "https://www.slugandlettuce.co.uk/bars/chelmsford/menus", checkedAt: "2026-12-28T11:27:39.279Z" },
    ],
  },
  {
    venueId: "venue-yl1de7", name: "Slug & Lettuce Tower Bridge",
    area: "Tower Bridge", town: "London",
    address: "Unit 1 Tower Bridge House St. Katharine's Docks, Tower Hamlets, Greater London, E1W 1DD",
    lat: 51.5085, lng: -0.0735102,
    title: lunch10.title, terms: lunch10.terms,
    source: "https://www.slugandlettuce.co.uk/bars/tower-bridge/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:43:06.468Z",
    windows: [
      { ...lunch10, source: "https://www.slugandlettuce.co.uk/bars/tower-bridge/offers/lunch-and-a-drink", checkedAt: "2026-12-28T11:43:06.468Z" },
      { ...evening15, source: "https://www.slugandlettuce.co.uk/bars/tower-bridge/offers/midweek-eats", checkedAt: "2026-12-28T11:43:08.625Z" },
    ],
    dayDeals: [
      { ...pints495, source: "https://www.slugandlettuce.co.uk/bars/tower-bridge/offers/beer-and-wine-offers", checkedAt: "2026-12-28T11:43:04.304Z" },
      { ...friday, source: "https://www.slugandlettuce.co.uk/bars/tower-bridge/offers/prosecco", checkedAt: "2026-12-28T11:43:10.714Z" },
    ],
  },
];
