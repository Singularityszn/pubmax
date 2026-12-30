export const OFFER_FILTERS = {
  freeDrink: "Free drink offers",
  twoForOne: "Two for one",
  pintDeal: "Pint deals",
  happyHour: "Happy hours",
  members: "Member deals",
  meal: "Meal and drink",
  walkIn: "Walk-ins welcome",
  deposit: "Deposit required",
  noDeposit: "No deposit",
  minimum: "Minimum spend stated",
  noMinimum: "No minimum spend",
} as const;

export type OfferFilter = keyof typeof OFFER_FILTERS;
type OfferCopy = { title: string; terms: string; pintDeal?: boolean; happyHour?: boolean };

const FOOD = /\b(?:burgers?|pizzas?|grazing boards?|roasts?|lunch|dinner|meals?|steaks?|wings|fish and chips|sandwich|breakfast|curry)\b/i;
const DRINK = /\b(?:drinks?|pints?|lager|beer|wine|cocktails?|cider|prosecco)\b/i;

function bookingTerm(text: string, term: RegExp) {
  const mentions = text.split(/[.!?;](?!\d)/).filter(sentence => term.test(sentence));
  if (mentions.length !== 1) return null;
  const line = mentions[0]!.replace(term, "condition");
  if (/\b(?:may|might|could|sometimes|possible|ask|check|subject to)\b/i.test(line)) return null;
  if (/\b(?:(?:no|zero|without (?:a )?)\s*condition|condition (?:is )?not (?:needed|required)|condition-free)\b/i.test(line)) return false;
  if (/\b(?:no|not|except|unless|optional|waived)\b/i.test(line)) return null;
  return /£\d|\b(?:requires?|required|must|applies|compulsory|payable|needed|mandatory)\b/i.test(line) ? true : null;
}

export function offerFacts({ title, terms }: OfferCopy) {
  const text = `${title}. ${terms}`;
  const walkIn = /\b(?:walk[ -]?ins? (?:are )?(?:welcome|accepted|only)|walk in without booking|no booking (?:needed|required))\b/i.test(text)
    && !/\b(?:no walk[ -]?ins?|bookings? only|no walk[ -]?in availability)\b/i.test(text);
  const deposit = bookingTerm(text, /\bdeposits?\b/i);
  const minimum = bookingTerm(text, /\bmin(?:imum)? (?:bar )?spend\b/i);
  const meal = FOOD.test(title) && DRINK.test(title)
    && /\b(?:with|and|plus|includes?)\b|[+&]|, pint/i.test(title)
    && !/\b(?:drink|beer|pint|wine) for £.+ with (?:a |an )?/i.test(title)
    && !/\b(?:add|upgrade|extra|free drink|free soft drink|off)\b/i.test(title);
  const amounts = [...title.matchAll(/£(\d+(?:\.\d{1,2})?)(?![\d.]|,\d)/g)];
  const total = meal && amounts.length === 1 && !/\b(?:from|each|pp|per child|per person|for two|two|kids?|children[’']?s)\b|\d\s*[-–]/i.test(title)
    ? Math.round(Number(amounts[0]![1]) * 100) : null;
  return { walkIn, deposit, minimum, meal, total };
}

export function matchesOfferFilter(offer: OfferCopy, filter: string): boolean {
  if (!filter) return true;
  const { title } = offer;
  // Match the listed benefit or its explicit flag, never conditions such as "excludes free drinks".
  switch (filter) {
    case "freeDrink":
      return /^(?:a )?free (?:pint|drink|soft drink)(?: or (?:soft drink|glass of wine))? (?:with|for) /i.test(title)
        || /^(?:meal deal with a free soft drink|members get their ninth draught pint free|cask club · buy six cask pints and get a free pint)$/i.test(title);
    case "twoForOne": {
      const item = title.split(/(?:^| and | or |saturday )(?:two[ -]for[ -]one|2[ -]for[ -]1) (?:on )?/i)[1];
      if (!item) return false;
      const drink = item.replace(/^(?:selected |all |saturday |house favourite |£[\d.]+ )?(?:alcohol-free )?/i, "");
      return /^(?:cocktails?|mocktails?|drinks?|beers?|pints?|wine|prosecco|gin|coronas?|spritzes|margaritas?|rum punch|long island iced teas?)\b/i.test(drink);
    }
    case "pintDeal": return offer.pintDeal === true;
    case "happyHour": return offer.happyHour === true || /\bhappy hours?\b/i.test(title);
    case "members": return /\b(?:members?|loyalty|cask club)\b/i.test(title);
  }
  const facts = offerFacts(offer);
  switch (filter) {
    case "meal": return facts.meal;
    case "walkIn": return facts.walkIn;
    case "deposit": return facts.deposit === true;
    case "noDeposit": return facts.deposit === false;
    case "minimum": return facts.minimum === true;
    case "noMinimum": return facts.minimum === false;
    default: return false;
  }
}
