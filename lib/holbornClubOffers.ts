import type { PubOffer } from "@/lib/operatorOffers";
import { holborn } from "@/lib/holbornClubMenu";

const days = [2, 3, 4, 5];
const until = "20:00";
const limit = "Until 8pm. Check the start time and discretionary 12.5% service charge.";
const pair = "Two for one. The offer gives no serving size. " + limit;

// The branch and offer menu give only an end time. The karaoke room
// timetable is separate and cannot supply the missing start.
export const holbornHappyHour: PubOffer = {
  venueId: holborn.id, name: holborn.name, address: holborn.address, area: "Holborn", town: holborn.city,
  lat: 51.51583, lng: -0.11201, checkedAt: holborn.checkedAt,
  source: "https://www.luckyvoice.com/documents/6a0ade5119f14aa256a05f3c",
  title: "Two matching cocktails for £16",
  terms: "Choose two of the same cocktail from the happy hour list. " + limit,
  windows: [],
  dayDeals: [
    { days, until },
    { days, until, title: "Two Camden Hells for £6.30", terms: pair },
    { days, until, title: "Two Camden Easy for £6.30", terms: pair },
    { days, until, title: "Two Camden Pale Ale for £6.30", terms: pair },
    { days, until, title: "Two apple ciders for £6", terms: pair },
    { days, until, title: "Two Lucky Saint IPA 0.5% for £6", terms: pair },
    { days, until, title: "Two Corona 0% for £5.80", terms: pair },
    { days, until, title: "Prosecco bottle for £30", terms: "Check the brand and bottle size. " + limit },
    {
      days, until, title: "Two non-alcoholic cocktails for £14",
      terms: "Soda Pop, Dancing Through Life, Aper-No Spritz or Se-Ño-Rita. Check if you can mix them. " + limit,
    },
    {
      days, until, title: "Two mocktails for £12",
      terms: "Abracadabra, Aloha, Walking On Sunshine or Wannabe. Check if you can mix them. " + limit,
    },
  ],
  exceptions: { "2026-12-29": [], "2026-12-30": [] },
};
