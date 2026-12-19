import { holidays } from "@/lib/decemberOffers";
import type { PubOffer } from "@/lib/operatorOffers";

export const winterOperatorHours: PubOffer[] = [
  {
    venueId: "venue-uk-w166106666", name: "The Vine",
    area: "Cheltenham", town: "Cheltenham",
    address: "47 High Street, Cheltenham, GL50 1DX",
    lat: 51.89789, lng: -2.0708,
    checkedAt: "2026-12-19T19:32:06.287Z",
    source: "https://thevinecheltenham.co.uk/menus/early-bird.pdf",
    title: "Happy Hours · selected drinks for £5",
    terms: "A pint of local cask ale, house cider or house lager. Organic prosecco 125ml. Organic house white or red, house rosé or orange wine 175ml. House gin with tonic, rum or vodka with mixer. Spirit measure unspecified.",
    windows: [
      { days: [1, 2, 3, 4, 5], start: "17:00", end: "18:30" },
    ],
    exceptions: holidays,
  },
  {
    venueId: "venue-bri-zk1t8v", name: "Vittoria",
    area: "Bristol", town: "Bristol",
    address: "57 Whiteladies Road, Bristol, BS8 2LY",
    lat: 51.4621344, lng: -2.6084562,
    checkedAt: "2026-12-19T19:34:12.298Z",
    source: "https://www.vittoriabristol.com/_files/ugd/b9bd1a_5627a6faeaaa456aac9c797cffe3ebaa.pdf",
    title: "Happy hour cocktails for £6",
    terms: "Respect Your Elders, Stingin’ Rodger, Helen of Troy, Hollywood’s Handshake, Coco Loco or Sex in the Sky.",
    windows: [
      { days: [0, 1, 2, 3, 4, 5, 6], start: "16:00", end: "19:00", dealId: "cocktails" },
      { days: [0, 1, 2, 3, 4, 5, 6], start: "16:00", end: "19:00", dealId: "draught-wine", title: "House draught drinks for £5 and house wine from £5.50", terms: "House lager, cider or ale. Draught size unspecified. House red, white or rosé £5.50 for a large glass or £18 per bottle." },
      { days: [0, 1, 2, 3, 4, 5, 6], start: "16:00", end: "19:00", dealId: "shooters", title: "Happy Shooters · four for £12 or £3.50 each", terms: "Cazcabel Coffee, Cazcabel Honey, DMF Cream Liqueur, Jaegermeister, Tequilarita or Sambuca. Ask before mixing." },
    ],
    dayDeals: [
      { days: [0, 1, 2, 3, 4, 5, 6], title: "Selected cocktails for £7 after 7pm", terms: "After 7pm only. Respect Your Elders, Stingin’ Rodger, Helen of Troy, Hollywood’s Handshake, Coco Loco or Sex in the Sky. No finish time published." },
    ],
    exceptions: holidays,
  },
  {
    venueId: "venue-uk-n757034722", name: "Nelson Butt",
    area: "Spilsby", town: "Spilsby",
    address: "10 Market Street Spilsby PE23 5JT",
    lat: 53.1735, lng: 0.09692,
    checkedAt: "2026-12-19T19:36:55.062Z",
    source: "https://www.nelsonbuttspilsby.co.uk/menu",
    title: "Lunch menu · hot drinks for £2 each",
    terms: "Coffee, cappuccino, latte, tea or hot chocolate. Serving sizes unspecified.",
    windows: [
      { days: [3, 4, 5, 6], start: "12:00", end: "14:00", dealId: "lunch-drinks" },
      { days: [3, 4, 5, 6], start: "12:00", end: "14:00", dealId: "childrens-lunch", title: "Children’s lunch with a drink and ice cream for £4.95", terms: "Chicken nuggets and chips, sausage and mash, fish fingers and chips or jacket potato with cheese and beans. Confirm the included drink." },
    ],
    exceptions: holidays,
  },
];
