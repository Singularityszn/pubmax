import { appendDecemberVenueOffers, decemberVenueOffers } from "@/lib/decemberVenueOffers";
import { burnsNightOffers } from "@/lib/burnsNightOffers";
import { localPubHours } from "@/lib/localPubHours";
import { localPubDays } from "@/lib/localPubDays";
import { pubMenuHours } from "@/lib/pubMenuHours";
import { pubMenuDays } from "@/lib/pubMenuDays";
import { pubWatchSpecials } from "@/lib/pubWatchSpecials";
import { regionalSouthHours } from "@/lib/regionalSouthHours";
import { regionalMidlandsDays } from "@/lib/regionalMidlandsDays";
import { regionalLondonAndWestDays } from "@/lib/regionalLondonAndWestDays";
import { regionalNorthHours } from "@/lib/regionalNorthHours";
import { regionalNorthWestDays } from "@/lib/regionalNorthWestDays";
import { regionalNorthDays } from "@/lib/regionalNorthDays";
import { regionalSouthDays } from "@/lib/regionalSouthDays";
import { localSouthDays } from "@/lib/localSouthDays";
import { localSouthHours } from "@/lib/localSouthHours";
import { localNorthDays } from "@/lib/localNorthDays";
import { localMidlandsDays } from "@/lib/localMidlandsDays";
import { localNorthHours } from "@/lib/localNorthHours";
import { localCardiffOffers } from "@/lib/localCardiffOffers";
import { pubWatchBundleOffers } from "@/lib/pubWatchBundleOffers";
import { winterSouthPubMenus } from "@/lib/winterSouthPubMenus";
import { winterDayOnlyMenus } from "@/lib/winterDayOnlyMenus";
import { winterNorthPubMenus } from "@/lib/winterNorthPubMenus";
import { cornerstoneOffers } from "@/lib/cornerstoneOffers";
import { decemberSpecials } from "@/lib/decemberSpecials";
import { decemberDayDeals } from "@/lib/decemberDayDeals";
import { decemberDrinksOffers } from "@/lib/decemberDrinksOffers";
import { decemberLondonOffers } from "@/lib/decemberLondonOffers";
import { decemberOffers, holidays } from "@/lib/decemberOffers";
import { decemberRegionalOffers } from "@/lib/decemberRegionalOffers";
import { pubAndBarSpecials } from "@/lib/pubAndBarSpecials";
import { pubWatchOffers } from "@/lib/pubWatchOffers";
import { weeklyPubOffers } from "@/lib/weeklyPubOffers";
import { localMenuOffers } from "@/lib/localMenuOffers";
import { simmonsOffers } from "@/lib/simmonsOffers";
import { weekdayAndDailyOffers } from "@/lib/weekdayAndDailyOffers";
import { winterBranchOffers } from "@/lib/winterBranchOffers";
import { winterDrinkDeals } from "@/lib/winterDrinkDeals";
import { winterPubOffers } from "@/lib/winterPubOffers";
import { winterBarOffers } from "@/lib/winterBarOffers";
import { clubNightOffers } from "@/lib/clubNightOffers";
import { northernClubOffers } from "@/lib/northernClubOffers";
import { holbornHappyHour } from "@/lib/holbornClubOffers";
import { roxyHappyHour } from "@/lib/roxyOffers";
import { oculistDeals } from "@/lib/brightonClubOffers";
import { winterDrinksOffers } from "@/lib/winterDrinksOffers";
import { pubWatchWeeklyOffers } from "@/lib/pubWatchWeeklyOffers";
import { regionalMenuOffers } from "@/lib/regionalMenuOffers";
import { operatorMenuHours } from "@/lib/operatorMenuHours";
import { winterTimedOffers } from "@/lib/winterTimedOffers";
import { winterDayOffers } from "@/lib/winterDayOffers";
import { winterNorthWestOffers } from "@/lib/winterNorthWestOffers";
import { winterYorkshireOffers } from "@/lib/winterYorkshireOffers";
import { winterLondonHours } from "@/lib/winterLondonHours";
import { winterLondonDays } from "@/lib/winterLondonDays";
import { winterMenuDeals } from "@/lib/winterMenuDeals";
import { winterBranchTimes } from "@/lib/winterBranchTimes";
import { winterBranchMeals } from "@/lib/winterBranchMeals";
import { winterMidlandsOffers } from "@/lib/winterMidlandsOffers";
import { winterNorthEastAndScotland } from "@/lib/winterNorthEastAndScotland";
import { reviewedOfferLocation } from "@/lib/reviewedOfferLocations";
import { localWinterOffers } from "@/lib/localWinterOffers";
import { winterTownOffers } from "@/lib/winterTownOffers";
import { winterOperatorHours } from "@/lib/winterOperatorHours";
import { winterChainOffers } from "@/lib/winterChainOffers";
import { winterOperatorDeals } from "@/lib/winterOperatorDeals";
import type { PubOffer } from "@/lib/operatorOffers";
import { decemberBranchOffers } from "@/lib/decemberBranchOffers";

// Published offers. Never include these amounts in ordinary prices or area estimates.
const publishedSchedules: PubOffer[] = [
  ...decemberVenueOffers,
  {
    venueId: "venue-uk-w927498816",
    name: "Tooth and Tiger",
    area: "Southgate",
    town: "Pontefract",
    address: "29 Southgate, Pontefract, WF8 1LN",
    lat: 53.68989,
    lng: -1.31229,
    checkedAt: "2026-12-26T08:04:48.887Z",
    source: "https://www.toothandtiger.co.uk/food-drink/",
    title: "Meal and a drink for £10 per person",
    terms: "Choose a sandwich, burger or salad with one drink. Ask which drinks qualify.",
    windows: [{ days: [4, 5], start: "16:00", end: "19:00" }],
  },
  {
    venueId: "venue-uk-w689683530",
    name: "Bill and Coo",
    area: "Harwood",
    town: "Bolton",
    address: "2-4 The Hillock, Harwood, Bolton, BL2 3HP",
    lat: 53.60495,
    lng: -2.39502,
    checkedAt: "2026-12-27T13:46:58.985Z",
    source: "https://billandcoo.co.uk/whats-happening/",
    title: "Two pizzas with house wine or two pints for £30",
    terms: "Two pizzas with a bottle of house wine or two pints. Ask which pints qualify.",
    windows: [{ days: [3], start: "16:00", end: "21:00" }],
  },
  {
    venueId: "venue-uk-n11174602112",
    name: "Dr Inks",
    area: "Coniscliffe Road",
    town: "Darlington",
    address: "3 Coniscliffe Road, Darlington, DL3 7EE",
    lat: 54.52344,
    lng: -1.55845,
    checkedAt: "2026-12-26T04:27:12.878Z",
    source: "https://drinksdarlington.co.uk/",
    title: "Grazing board and drinks for £45 per person",
    terms: "Includes 90 minutes of drinks. Choose from five cocktails, Prosecco and lager. Check booking and last sitting times with the bar.",
    windows: [{ days: [5, 6, 0], start: "12:00", end: "16:00" }],
  },
  {
    venueId: "venue-uk-n6432683143",
    name: "Bar 32",
    area: "The Lanes",
    town: "Brighton",
    address: "32 Duke Street, Brighton, BN1 1AG",
    lat: 50.82289,
    lng: -0.14298,
    checkedAt: "2026-12-27T14:36:00.522Z",
    source: "https://no32dukestreet.com/bar",
    title: "Happy hour cocktails for £8.50",
    terms: "Sunday to Friday. Ask the bar for happy hour times and the cocktail list.",
    windows: [],
    dayDeals: [{ days: [0, 1, 2, 3, 4, 5], happyHour: true }],
  },
  {
    venueId: "venue-uk-w863500628",
    name: "The Three Compasses",
    area: "Dalston",
    town: "London",
    address: "99, Dalston Lane, London, E8 1NH",
    lat: 51.54831,
    lng: -0.06864,
    checkedAt: "2026-12-17T05:51:53.705Z",
    source: "https://www.3compasses.com/drinks-menu",
    title: "£4.90 selected pints",
    terms: "Lost and Grounded Helles or Wanna Go To The Sun. Also £5.50 for 175ml house wine, £4 single house spirit with mixer or two selected cocktails for £14.",
    windows: [{ pintDeal: true, days: [1, 2, 3, 4, 5, 6, 0], start: "18:00", end: "19:00"}, { pintDeal: true, days: [1, 2, 3, 4, 5, 6], start: "22:00", end: "23:00"}, { pintDeal: true, days: [0], start: "22:00", end: "22:30"}],
    exceptions: {"2026-12-24": [], "2026-12-25": [], "2026-12-26": [], "2026-12-27": [], "2026-12-28": [], "2027-01-01": []},
  },
  {
    venueId: "venue-uk-n1314592576",
    name: "The White Lion",
    area: "Streatham",
    town: "London",
    address: "232-234, Streatham High Road, London, SW16 1BB",
    lat: 51.43079,
    lng: -0.12966,
    checkedAt: "2026-12-17T07:10:21.897Z",
    source: "https://www.whitelionsw16.co.uk/drinks",
    title: "2-for-1 cocktails",
    terms: "Special events can change the offer. Check the event listing before you go.",
    windows: [{days: [4, 5, 6], start: "18:00", end: "20:30"}, {days: [0], start: "17:00", end: "19:30"}],
    exceptions: {
      "2026-12-17": [{days: [4], start: "18:00", end: "20:30", title: "2-for-1 cocktails", terms: "Free entry unless there is a live PA.", source: "https://www.whitelionsw16.co.uk/new-events"}],
      "2026-12-18": [{days: [5], start: "18:00", end: "20:30", title: "2-for-1 cocktails and house spirits", terms: "21+ only. Free before 21:00, £5 after. Free for Soul Club members.", source: "https://www.whitelionsw16.co.uk/new-events"}],
      "2026-12-19": [{days: [6], start: "18:00", end: "20:30", title: "2-for-1 cocktails and house spirits", terms: "21+ only. Free before 21:00, £5 after. Free for Soul Club members.", source: "https://www.whitelionsw16.co.uk/new-events"}],
      "2026-12-20": [],
      "2026-12-23": [{days: [3], start: "18:00", end: "20:30", title: "2-for-1 cocktails", terms: "Extra Wednesday event. £5 from 21:00.", source: "https://www.whitelionsw16.co.uk/new-events"}],
      "2026-12-24": [{days: [4], start: "18:00", end: "20:30", title: "2-for-1 cocktails", terms: "Christmas Eve event.", source: "https://www.whitelionsw16.co.uk/new-events"}],
      "2026-12-26": [{days: [6], start: "18:00", end: "20:30", title: "2-for-1 cocktails and house spirits", terms: "21+ only. £10 entry from 20:00.", source: "https://www.whitelionsw16.co.uk/new-events"}],
      "2026-12-27": [{days: [0], start: "17:00", end: "19:30", title: "2-for-1 cocktails and house spirits", terms: "21+ only. Free before 20:00, £5 after. Early arrival recommended and entry not guaranteed.", source: "https://www.whitelionsw16.co.uk/new-events"}],
      "2026-12-25": [],
      "2026-12-31": [], "2027-01-01": [],
    },
  },
  {
    venueId: "venue-uk-w159052524",
    name: "The Flying Horse",
    area: "Liverpool Street",
    town: "London",
    address: "52, Wilson Street, London, EC2A 2ER",
    lat: 51.52044,
    lng: -0.08499,
    checkedAt: "2026-12-17T07:10:21.343Z",
    source: "https://www.flyinghorsepub.co.uk/wp-content/uploads/2026/10/Flying_Horse_Drinks_web.pdf#page=2",
    title: "2-for-1 cocktails, G&Ts and Coronas",
    terms: "Also £3.80 real ale (size unspecified) and £24 Prosecco bottles.",
    windows: [
      {days: [1, 2, 3, 4, 5], start: "16:00", end: "19:00"},
      { days: [1, 2, 3, 4, 5], start: "16:00", end: "19:00", dealId: "house-wine",
        title: "House wine for £18 a bottle",
        terms: "Weekday happy hour. Confirm qualifying house wine.",
        source: "https://pubwatchuk.co.uk/london/venue/london--the-flying-horse--w159052524",
        checkedAt: "2026-12-19T19:07:57.349Z",
      },
    ],
    exceptions: {
      "2026-12-25": [], "2026-12-28": [], "2027-01-01": [],
      "2026-12-31": [{days: [4], start: "16:00", end: "21:00", title: "2-for-1 cocktails and G&Ts", terms: "New Year’s Eve extension. Free entry.", source: "https://www.flyinghorsepub.co.uk/"}],
    },
  },
  {
    venueId: "venue-6yj07d",
    name: "The Duke of Edinburgh",
    area: "Brixton",
    town: "London",
    address: "204, Ferndale Road, London, SW9 8AG",
    lat: 51.4633,
    lng: -0.12004,
    checkedAt: "2026-12-17T07:16:31.704Z",
    source: "https://dukeofedinburghpub.com/drinks-menu/",
    title: "Two cocktails for £15",
    terms: "From opening time. Check entry restrictions for major sporting events.",
    windows: [{days: [1, 2, 3, 4], start: "16:00", end: "19:00"}, {days: [5], start: "15:00", end: "19:00"}],
    dayDeals: [{days: [1], until: "21:00", title: "£7 margaritas until 21:00", terms: "Mondays. Ask when the offer starts."}],
  },
  {
    venueId: "venue-uk-w1334276049", name: "Portsmouth Arms",
    area: "Basingstoke", town: "Basingstoke",
    address: "Hatch Warren Lane, Hatch Warren Basingstoke, Hampshire RG22 4RA",
    lat: 51.2347, lng: -1.11731,
    checkedAt: "2026-12-27T00:23:40.370Z",
    source: "https://www.portsmoutharmshatchwarren.co.uk/tcs/",
    title: "£5 selected pints or house wine",
    terms: "During drinks service. Choose a selected Badger or Outland pint or a 175ml house red, white or rosé. Adults only. Bring ID. Subject to availability. No substitutions, upgrades, cash alternative or other discounts.",
    windows: [{ days: [1, 2, 3, 4], start: "16:00", end: "19:00", dealId: "5-selected-pints-or-house-wine", pintDeal: true }],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-w171437884", name: "The Black Swan",
    area: "Pease Pottage", town: "Pease Pottage",
    address: "Old Brighton Road, Pease Pottage, Crawley, West Sussex, RH11 9AJ",
    lat: 51.08356, lng: -0.20304,
    checkedAt: "2026-12-27T00:17:06.237Z",
    source: "https://www.blackswanpeasepottage.co.uk/tcs",
    title: "£5 selected pints or house wine",
    terms: "During drinks service. Choose a selected Badger or Outland pint or a 175ml house red, white or rosé. Adults only. Bring ID. Subject to availability. No substitutions, upgrades, cash alternative or other discounts.",
    windows: [{ days: [1, 2, 3, 4], start: "16:00", end: "19:00", dealId: "5-selected-pints-or-house-wine", pintDeal: true }],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-w348370529",
    name: "De Havilland Arms",
    area: "Elvetham Heath",
    town: "Fleet",
    address: "The Key, Elvetham Heath, Fleet, Hampshire GU51 1HA",
    lat: 51.290078,
    lng: -0.8582679,
    checkedAt: "2026-12-19T10:57:48.244Z",
    source: "https://www.dehavillandarms.co.uk/tcs",
    title: "£5 selected pints or house wine",
    terms: "Selected Badger or Outland pints or one 175ml house wine (red, white or rosé). During drinks service, subject to availability. No swaps, upgrades, cash alternative or other offers or discounts. Challenge 25 applies. Bring ID.",
    windows: [{days: [1, 2, 3, 4], start: "16:00", end: "19:00"}],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-w293288639",
    name: "The Rock Craft House",
    area: "Horsham",
    town: "Horsham",
    address: "38 East Street, Horsham RH12 1HL",
    lat: 51.0614494,
    lng: -0.3264867,
    checkedAt: "2026-12-17T07:17:57.476Z",
    source: "https://www.therockhorsham.com/drinks",
    title: "Two cocktails for £9.95",
    terms: "Cocktail menu only. Check which combinations qualify.",
    windows: [{days: [1, 2, 3, 4, 5], start: "17:00", end: "19:30"}],
  },
  {
    venueId: "venue-uk-w1417183810",
    name: "The Black Boy",
    area: "Oving",
    town: "Aylesbury",
    address: "Church Lane, Oving, Aylesbury, Buckinghamshire HP22 4HN",
    lat: 51.8854944,
    lng: -0.865164,
    checkedAt: "2026-12-17T07:17:09.623Z",
    source: "https://www.theblackboyoving.co.uk/news-offers/happy-hour-drinks/",
    title: "20% off all drinks",
    terms: "Includes draught, wine, spirits and mixers. Sunday finishes at 18:00.",
    windows: [{days: [1, 2, 3, 4, 5, 6], start: "17:00", end: "19:00"}, {days: [0], start: "17:00", end: "18:00"}],
  },
  {
    venueId: "venue-uk-n2526561914", name: "The William Gunn",
    area: "Nottingham", town: "Nottingham",
    address: "19 Radcliffe Rd, West Bridgford, Nottingham NG2 5FF",
    lat: 52.93797, lng: -1.13264,
    checkedAt: "2026-12-26T05:30:16.226Z",
    source: "https://www.thewilliamgunn.co.uk/wp-content/uploads/2025/02/WG_A5-Menu_Drinks-FEB-2025_v3.pdf",
    title: "Two cocktails for £14",
    terms: "Check eligible cocktails at the bar.",
    windows: [
      { days: [5], start: "17:00", end: "00:00", dealId: "two-cocktails-for-14" },
      { days: [1], start: "16:00", end: "19:00", dealId: "30-off-draught-and-cask-drinks", title: "30% off draught and cask drinks", terms: "Monday Stumps promotion. Check the qualifying drinks.", source: "https://www.thewilliamgunn.co.uk/kitchen/", checkedAt: "2026-12-27T01:04:45.533Z" },
    ],
    dayDeals: [
      { days: [0, 6], terms: "All day at the weekend. Check eligible cocktails." },
      { days: [3], title: "Pie and a selected drink for £13", terms: "From 5pm. All pies qualify. Ask which drinks are included.", source: "https://www.thewilliamgunn.co.uk/kitchen/", checkedAt: "2026-12-27T01:04:45.533Z" },
      { days: [4], title: "Two steaks and house wine or two pints for £35", terms: "From 5pm. Includes a bottle of house wine or two pints. Sirloin excluded.", source: "https://www.thewilliamgunn.co.uk/kitchen/", checkedAt: "2026-12-27T01:04:45.533Z" },
      { days: [5, 6], title: "Two mains and wine or two pints for £35", terms: "From 5pm Friday and all day Saturday. Includes a bottle of wine or two pints. Excludes steak.", source: "https://www.thewilliamgunn.co.uk/kitchen/", checkedAt: "2026-12-27T01:04:45.533Z" },
    ],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-w285821662",
    name: "The Stag Inn",
    area: "Little Easton",
    town: "Great Dunmow",
    address: "Duck Street, Little Easton, Great Dunmow, Essex CM6 2JE",
    lat: 51.8925665,
    lng: 0.3359328,
    checkedAt: "2026-12-19T11:02:02.732Z",
    source: "https://www.thestagatlittleeaston.co.uk/",
    title: "£5 off a bottle of wine",
    terms: "Any bottle of wine on Wednesday.",
    windows: [{days: [3], start: "17:00", end: "21:00"}, {days: [5], start: "16:00", end: "20:00", title: "£22 bottle of Prosecco", terms: "Fizz Friday. Bottles only."}],
    endDate: "2027-01-01", // Closed 2 to 19 January, beyond this listing’s freshness period.
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-n3646115827",
    name: "The Bull on Bell Street",
    area: "Henley-on-Thames",
    town: "Henley-on-Thames",
    address: "57-59 Bell Street, Henley-on-Thames, Oxfordshire RG9 2BA",
    lat: 51.5392433,
    lng: -0.904566,
    checkedAt: "2026-12-17T07:17:43.075Z",
    source: "https://www.bullonbell.co.uk/",
    title: "2-for-1 cocktails and spritzes",
    terms: "Golden Hours. Check which combinations qualify.",
    windows: [{days: [1, 2, 3, 4], start: "17:00", end: "18:00"}],
  },
  {
    venueId: "venue-uk-n308766767", name: "The Geese",
    area: "Brighton", town: "Brighton",
    address: "THE GEESE BRIGHTON, 16 SOUTHOVER STREET, BRIGHTON, BN2 9UA",
    lat: 50.82932, lng: -0.13039,
    checkedAt: "2026-12-26T02:38:33.891Z",
    source: "https://thegeesebrighton.com/drink",
    title: "Two cocktails for £12",
    terms: "All cocktails on Thursday.",
    windows: [],
    dayDeals: [{ days: [4] }],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-n3489012913", name: "Maris & Otter",
    area: "Brighton", town: "Brighton",
    address: "113-114 Western Road, Brighton, East Sussex, BN1 2AB",
    lat: 50.8251, lng: -0.1553,
    checkedAt: "2026-12-26T05:30:26.466Z",
    source: "https://www.themarisandotter.co.uk/drinks",
    title: "Two cocktails for £15",
    terms: "Check the eligible selection.",
    windows: [],
    dayDeals: [
      { days: [1, 2, 3] },
      { days: [5], title: "Large prosecco for £20", terms: "Large size as advertised. Volume not stated." },
      { days: [5, 6], title: "Four shots for £12" },
    ],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-n692183465",
    name: "The George Inn",
    area: "Robertsbridge",
    town: "Robertsbridge",
    address: "High Street, Robertsbridge, East Sussex TN32 5AW",
    lat: 50.9842958,
    lng: 0.4746025,
    checkedAt: "2026-12-19T10:59:37.359Z",
    source: "https://thegeorgerobertsbridge.co.uk/foodanddrink",
    title: "Burger and a pint for £16",
    terms: "Monday meal deal. Unavailable on 28 December 2026.",
    windows: [],
    dayDeals: [{days: [1]}],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-w417282969", name: "Village",
    area: "Brighton", town: "Brighton",
    address: "129 Islingword Road, Brighton, UK, BN2 9SH",
    lat: 50.83087, lng: -0.12777,
    checkedAt: "2026-12-26T04:18:54.305Z",
    source: "https://www.villagebrighton.com/",
    title: "Hot drink and pastry for £4.50",
    terms: "Any hot drink with a pastry.",
    windows: [],
    dayDeals: [{ days: [0, 1, 2, 3, 4, 5, 6] }],
    exceptions: holidays,
  },
  ...decemberBranchOffers,
  {
    venueId: "venue-uk-n4608735556",
    name: "Nautico Lounge",
    area: "Weymouth",
    town: "Weymouth",
    address: "66 St Thomas Street, Weymouth DT4 8EL",
    lat: 50.6090983,
    lng: -2.4550311,
    checkedAt: "2026-12-17T08:57:37.959Z",
    source: "https://thelounges.co.uk/nautico",
    title: "Two of the same cocktail for £13.25",
    terms: "From 17:00 until closing. Last orders may be earlier.",
    windows: [{days: [0, 1, 2, 3, 4], start: "17:00", end: "22:00"}, {days: [5, 6], start: "17:00", end: "23:00"}],
    dayDeals: [
      {days: [1], title: "A drink or pudding with a main", terms: "Mondays from 17:00. Buy a burger, main or salad. Choose a pint of Cruzcampo, 175ml house wine, a soft drink or a pudding at no extra cost."},
      {days: [2], title: "Three tapas and a drink for £13.95", terms: "Tuesdays from 17:00. Choose a glass of wine, a pint of Cruzcampo or a soft drink."},
    ],
    exceptions: {"2026-12-24": [], "2026-12-25": [], "2026-12-26": [], "2026-12-31": [], "2027-01-01": []},
  },
  {
    venueId: "venue-uk-w679205542",
    name: "Como Lounge",
    area: "Witney",
    town: "Witney",
    address: "34 Market Square, Witney OX28 6BB",
    lat: 51.7838816,
    lng: -1.4858686,
    checkedAt: "2026-12-17T08:57:40.958Z",
    source: "https://thelounges.co.uk/como/",
    title: "Two of the same cocktail for £13.25",
    terms: "From 17:00 until closing. Last orders may be earlier.",
    windows: [{days: [0, 1, 2, 3, 4], start: "17:00", end: "23:00"}, {days: [5, 6], start: "17:00", end: "00:00"}],
    dayDeals: [
      {days: [1], title: "A drink or pudding with a main", terms: "Mondays from 17:00. Buy a burger, main or salad. Choose a pint of Cruzcampo, 175ml house wine, a soft drink or a pudding at no extra cost."},
      {days: [2], title: "Three tapas and a drink for £13.95", terms: "Tuesdays from 17:00. Choose a glass of wine, a pint of Cruzcampo or a soft drink."},
    ],
    exceptions: {"2026-12-31": [{days: [4], start: "17:00", end: "22:00"}], "2027-01-01": [{days: [5], start: "17:00", end: "21:00"}]},
  },
  {
    venueId: "venue-uk-w316387725",
    name: "Quinto Lounge",
    area: "Sutton Coldfield",
    town: "Sutton Coldfield",
    address: "21-23 Birmingham Road, Sutton Coldfield B72 1QA",
    lat: 52.5593943,
    lng: -1.8258515,
    checkedAt: "2026-12-17T08:57:42.456Z",
    source: "https://thelounges.co.uk/quinto/",
    title: "Two of the same cocktail for £13.25",
    terms: "From 17:00 until closing. Last orders may be earlier.",
    windows: [{days: [0, 1, 2, 3, 4], start: "17:00", end: "23:00"}, {days: [5, 6], start: "17:00", end: "00:00"}],
    dayDeals: [
      {days: [1], title: "A drink or pudding with a main", terms: "Mondays from 17:00. Buy a burger, main or salad. Choose a pint of Cruzcampo, 175ml house wine, a soft drink or a pudding at no extra cost."},
      {days: [2], title: "Three tapas and a drink for £13.95", terms: "Tuesdays from 17:00. Choose a glass of wine, a pint of Cruzcampo or a soft drink."},
    ],
    exceptions: {"2026-12-24": [], "2026-12-25": [], "2026-12-26": [], "2026-12-31": [], "2027-01-01": []},
  },
  {
    venueId: "venue-uk-n11201782985",
    name: "Lupo Lounge",
    area: "Wolverhampton",
    town: "Wolverhampton",
    address: "12-13 Dudley Street, Wolverhampton WV1 3EY",
    lat: 52.5850074,
    lng: -2.1266058,
    checkedAt: "2026-12-17T08:57:43.959Z",
    source: "https://thelounges.co.uk/lupo/",
    title: "Two of the same cocktail for £13.25",
    terms: "From 17:00 until closing. Last orders may be earlier.",
    windows: [{days: [0, 1, 2, 3, 4], start: "17:00", end: "22:00"}, {days: [5, 6], start: "17:00", end: "23:00"}],
    dayDeals: [
      {days: [1], title: "A drink or pudding with a main", terms: "Mondays from 17:00. Buy a burger, main or salad. Choose a pint of Cruzcampo, 175ml house wine, a soft drink or a pudding at no extra cost."},
      {days: [2], title: "Three tapas and a drink for £13.95", terms: "Tuesdays from 17:00. Choose a glass of wine, a pint of Cruzcampo or a soft drink."},
    ],
    exceptions: {"2026-12-24": [], "2026-12-25": [], "2026-12-26": [], "2026-12-31": [], "2027-01-01": []},
  },
  ...decemberOffers,
  ...decemberRegionalOffers,
  ...decemberLondonOffers,
  ...decemberDayDeals,
  ...decemberSpecials,
  ...winterOperatorDeals,
  ...winterBranchOffers,
  ...winterDrinkDeals,
  ...winterPubOffers,
  ...burnsNightOffers,
  ...winterBarOffers,
  ...winterDrinksOffers,
  ...pubWatchWeeklyOffers,
  oculistDeals,
  roxyHappyHour,
  holbornHappyHour,
  ...northernClubOffers,
  ...clubNightOffers,
  ...winterTimedOffers,
  ...operatorMenuHours,
  ...regionalMenuOffers,
  ...weekdayAndDailyOffers,
  ...pubAndBarSpecials,
  ...pubWatchSpecials,
  ...weeklyPubOffers,
  ...localMenuOffers,
  ...winterDayOffers,
  ...winterNorthWestOffers,
  ...winterYorkshireOffers,
  ...winterLondonHours,
  ...winterLondonDays,
  ...winterMidlandsOffers,
  ...winterBranchMeals,
  ...winterBranchTimes,
  ...winterSouthPubMenus,
  ...winterDayOnlyMenus,
  ...winterNorthPubMenus,
  ...localSouthDays,
  ...localSouthHours,
  ...localNorthDays,
  ...localMidlandsDays,
  ...localNorthHours,
  ...localCardiffOffers,
  ...pubWatchBundleOffers,
  ...regionalSouthHours,
  ...regionalMidlandsDays,
  ...regionalLondonAndWestDays,
  ...regionalNorthHours,
  ...regionalNorthWestDays,
  ...regionalNorthDays,
  ...regionalSouthDays,
  ...localPubHours,
  ...localPubDays,
  ...pubMenuHours,
  ...pubMenuDays,
  ...winterMenuDeals,
  ...winterNorthEastAndScotland,
  ...winterOperatorHours,
  ...localWinterOffers,
  ...winterTownOffers,
  ...winterChainOffers,
  ...cornerstoneOffers,
  ...decemberDrinksOffers,
  ...simmonsOffers,
  ...pubWatchOffers,
];

// A schedule checked before Christmas with no holiday dates was checked only to 23 December.
// A regular weekday is not evidence of festive service. Keep any dated hours the pub supplied.
export const publishedOffers: PubOffer[] = publishedSchedules.flatMap((entry) => {
  const location = reviewedOfferLocation(entry.venueId, entry.source);
  if (location === null) return [];
  const pub = appendDecemberVenueOffers(location ? { ...entry, ...location } : entry);
  const checked = pub.exceptions || pub.endDate || pub.checkedAt >= "2026-12-24" ? pub : { ...pub, endDate: "2026-12-23" };
  return { ...checked, exceptions: { ...holidays, ...checked.exceptions } };
});
