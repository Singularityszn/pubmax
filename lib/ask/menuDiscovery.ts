import { eveningRequest, orderRequest } from "./nightOrder";
import { BEERS } from "@/lib/beers";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { namesZeroBeer } from "@/lib/nonAlcoholicDrinks";
import type { OfferFilter } from "@/lib/offerFacts";

const MEAL = /\b(burger|pizza|roast|lunch|dinner|meal|steak|curry|breakfast|sandwich|wings|fish and chips)s?\b/i;
const DRINK = /\b(soft drink|drink|pint|beer|wine|lager|cider|prosecco|cocktail)s?\b/i;

export function menuSearch(query: string) {
  if (/\b(?:crawl|route|calories|allerg(?:y|ies)|opening hours|directions)\b/i.test(query)) return null;
  if (/\b(?:private (?:dining |function )?rooms?|function rooms?|room hire|hire (?:a |the )?room|private hire)\b/i.test(query)) return { kind: "room" } as const;
  if (/\btables?\b/i.test(query) && /\b(?:available|availability|free|tonight|tomorrow|today|book|reserve|for \d+|for (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\b/i.test(query)
    && !/\b(?:pool|snooker|ping pong|table tennis|deposit|minimum spend)\b/i.test(query)) return { kind: "table" } as const;
  const order = eveningRequest(query) ?? orderRequest(query);
  if (order) return order;
  if (/\b(?:best|top|good|quality|ratings?|rated|rate|nicest|great)\b/i.test(query)
    && venueRequirementsInText(query).some(item => {
      if (item.kind !== "drink" || item.match.by !== "brand") return false;
      const { brand } = item.match;
      return BEERS.some(beer => beer.id === brand.id);
    })
    && !namesZeroBeer(query) && !/\b(?:round|deal|burger|pizza|roast|meal|cheapest|price|prices|offers?|bottle|can of|half|seats?|quiet)\b/i.test(query)) return { kind: "quality" } as const;
  const format = query.match(/\b(draught|draft|on tap|bottles?|bottled|canned|cans|can of)\b|\bin (?:a )?(can)\b/i);
  if (format && namesZeroBeer(query) && !/\b(?:wine|cider|spirits?|prosecco)\b/i.test(query)) {
    const word = (format[1] ?? format[2]!).toLowerCase();
    return { kind: "alcoholFree", format: word.startsWith("can") ? "can" : word.startsWith("bott") ? "bottle" : "draught" } as const;
  }
  let meal = query.match(MEAL)?.[1]?.toLowerCase();
  const drink = query.match(DRINK)?.[1]?.toLowerCase();
  const filters: OfferFilter[] = [];
  if (/\bfree (?:soft drinks?|drinks?|pints?)\b/i.test(query) && !/\b(?:alcohol|gluten|sugar|dairy)[ -]free\b/i.test(query)) {
    filters.push("freeDrink");
    if (!meal && /\bpies?\b/i.test(query)) meal = "pie";
  } else if (drink && /\b(?:two[ -]for[ -]one|2[ -]for[ -]1)\b/i.test(query)) {
    filters.push("twoForOne");
  } else if (meal && drink) filters.push("meal");
  if (/\b(?:walk-ins?|walk ins|walk in (?:pubs?|bars?|without)|can (?:i|we) (?:just )?walk in|without (?:a )?booking|no booking)\b/i.test(query)) filters.push("walkIn");
  if (/\bdeposits?\b/i.test(query)) filters.push(/\b(?:(?:no|without (?:a )?)\s*deposits?|deposit-free)\b/i.test(query) ? "noDeposit" : "deposit");
  if (/\bmin(?:imum)? (?:bar )?spend\b/i.test(query)) {
    filters.push(/\b(?:no|zero|without (?:a )?)\s*min(?:imum)? (?:bar )?spend\b/i.test(query) ? "noMinimum" : "minimum");
  }
  return filters.length ? { kind: "offer", filters, meal, drink } as const : null;
}

export type MenuSearch = NonNullable<ReturnType<typeof menuSearch>>;

/** A pint or a volume alone says nothing about the container or tap. */
export function alcoholFreeFormat(name: string, serving?: string | null) {
  const words = `${name} ${serving ?? ""}`;
  const bottle = /\bbottles?\b|\bbottled\b/i.test(words);
  const can = /\b(?:cans?|canned|tins?)\b/i.test(words);
  if (bottle && can) return null;
  if (bottle) return "bottle";
  if (can) return "can";
  if (/\b(?:draught|draft|on tap)\b/i.test(serving ?? "") || /\b(?:micro[ -]?draught|on (?:tap|draught|draft)|draught (?:lager|beer|stout))\b/i.test(name)) return "draught";
  return null;
}
