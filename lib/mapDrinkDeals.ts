import { offerDate, offerSlots, slotsForVisit, type PubOffer } from "@/lib/operatorOffers";

const DRINK_TITLE = /\b(?:drinks?|pints?|lagers?|beers?|ciders?|wine|cocktails?|mocktails?|happy hours?|spritz(?:es)?|gin|g&ts?|prosecco|champagne|fizz|margaritas?|martinis?|negronis?|spirits?|aperitivos?|guinness|carlsberg|strongbow|doubles|quicktails|buzzball[sz])\b/i;

export function isDrinkDeal(deal: { title: string; pintDeal?: boolean }): boolean {
  return Boolean(deal.pintDeal) || DRINK_TITLE.test(deal.title);
}

/** Pubs arrive nearest first. Only a timed, reviewed window can put a marker on the map. */
export function mapDrinkDeals(pubs: readonly PubOffer[], now: number) {
  const date = offerDate(now, 0);
  const slots = pubs.flatMap((pub) => slotsForVisit(pub, date, "", now)).filter(isDrinkDeal);
  const live = slots.filter((slot) => slot.startsAt <= now);
  const upcoming = slots.filter((slot) => slot.startsAt > now);
  if (!live.length && !upcoming.length) {
    const tomorrow = offerDate(now, 1);
    upcoming.push(...pubs.flatMap((pub) => offerSlots(pub, tomorrow, now)).filter(isDrinkDeal));
  }
  return { live, upcoming: upcoming.sort((a, b) => a.startsAt - b.startsAt) };
}
