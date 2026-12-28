import "server-only";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { askedDays, detectWhatsOnIntent } from "@/lib/concierge/whatsOn";
import { haystackMatchesBrand } from "@/lib/drinkBrands";
import { namesZeroBeer } from "@/lib/nonAlcoholicDrinks";
import { matchesOfferFilter, offerFacts } from "@/lib/offerFacts";
import { dayDealsForVisit, offerDayName, offerDays, offerTimeLabel, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { isNonPublicVenue } from "@/lib/venueKindFilters";
import { linkedPlanPubId } from "@/lib/venuePlanDoor";
import { alcoholFreeFormat, type MenuSearch } from "./menuDiscovery";
import { clockTime } from "./clockTime";
import type { AskToolContext } from "./toolContract";
import type { AskCard } from "./types";
import { menuAnswer as answer, menuBudget as budget, menuLocation as location } from "./menuMatching";
import { eveningAnswer, orderAnswer } from "./nightOrder.server";
import { ratedBeer, roomHire } from "./pubChoices.server";

async function alcoholFree(ctx: AskToolContext, search: Extract<MenuSearch, { kind: "alcoholFree" }>) {
  const { query, cityId } = ctx;
  const place = location(ctx);
  const limit = budget(query);
  const serving = /\bhalf(?: a)? pint\b/i.test(query) ? "half pint"
    : search.format === "draught" || /\bpints?\b/i.test(query) ? "pint" : null;
  const brands = venueRequirementsInText(query).flatMap(item => item.kind === "drink" && item.match.by === "brand" ? [item.match.brand] : []);
  const [venues, bundle] = await Promise.all([loadConciergeVenues(cityId), ukPriceBundleReader()]);
  if (bundle.status === "unavailable") return answer("venue_drinks", "I couldn’t check the drinks menus just now.", [], true);
  const cards: AskCard[] = [];
  for (const venue of venues) {
    if (venue.promoted || isNonPublicVenue(venue) || ctx.excludeVenueIds?.has(venue.id)
        || !place.matches(venue, venue.area, "London")) continue;
    const options = authoritativeBundleRows(bundle.rowsFor(venue.id)).filter(row => {
      const label = row.drinkLabel;
      if (row.standing !== "listed" || row.category !== "alcohol-free" || !row.sourceUrl || !row.observedAt || !label
          || !namesZeroBeer(label) || /\blow[ -]alcohol\b|\b0[.,][1-9]\d*\s*%/i.test(label)) return false;
      if (!/\b(?:alcohol[ -]?free|non[ -]?alcoholic|0[.,]0+|zero|cero|alkoholfrei|beck.s blue)\b|\b0\s*%/i.test(label)) return false;
      if (!/\b(?:beer|lager|stout|ipa|ale|guinness|heineken|stella|corona|beck.s|peroni|asahi|moretti|erdinger|brewdog|san miguel|lucky saint)\b/i.test(label)) return false;
      if (brands.some(brand => !haystackMatchesBrand(label, brand))) return false;
      if (limit !== null && Math.round(row.priceGbp * 100) > limit) return false;
      if (serving && row.servingSize?.trim().toLowerCase() !== serving) return false;
      return alcoholFreeFormat(label, row.servingSize) === search.format;
    });
    const row = options.sort((a, b) => a.priceGbp - b.priceGbp)[0];
    if (!row) continue;
    cards.push({
      key: venue.id, venueId: venue.id, title: venue.name, place: venue.area, price: row.priceGbp,
      note: [row.drinkLabel, row.servingSize].filter(Boolean).join(" · "),
      provenance: { kind: "published-menu", label: row.publisher || venue.name, url: row.sourceUrl! },
    });
  }
  cards.sort((a, b) => a.price! - b.price!);
  const description = search.format === "draught" ? `on draught (${serving})` : `in a ${search.format}`;
  return answer("venue_drinks", cards.length
    ? `Menus listing alcohol-free beer ${description} ${place.label}. Check availability with the pub.`
    : `I couldn’t confirm a matching alcohol-free beer ${description} ${place.label}.`, cards.slice(0, 4));
}

async function checkPlanActions(cards: AskCard[], cityId: AskToolContext["cityId"]) {
  if (!cards.length) return;
  const [national, city] = await Promise.all([
    lookupUkBasePubs(cards.map(card => card.venueId).filter(isNationalBaseVenueId)),
    cards.every(card => isNationalBaseVenueId(card.venueId)) ? [] : loadConciergeVenues(cityId),
  ]);
  for (const card of cards) {
    const row = national.get(card.venueId);
    const eligible = row?.status === "ready" ? linkedPlanPubId(row.pub) === card.venueId
      : city.some(venue => venue.id === card.venueId && !venue.promoted && !isNonPublicVenue(venue));
    if (!eligible) card.mapOnly = true;
  }
}

function offerWindow(query: string, now: number) {
  const asked = detectWhatsOnIntent("deals " + query);
  const weekday = asked?.weekday;
  const days = offerDays(now);
  const dates = weekday !== undefined ? days.filter(date => new Date(date).getUTCDay() === weekday)
    : asked?.window === "weekend" || asked?.window === "next weekend" ? days.filter(date => askedDays(asked, now).includes(date))
    : /\btomorrow\b/i.test(query) ? days.slice(1, 2)
    : /\b(?:today|tonight|now|at \d)/i.test(query) ? days.slice(0, 1) : days;
  const time = clockTime(query, now);
  return { dates, time };
}

function offerCriteria(request: Extract<MenuSearch, { kind: "offer" | "evening" }>) {
  if (request.kind === "offer") return { search: request, night: null };
  const meal = ["food", "dinner", "lunch"].includes(request.meal ?? "") ? "meal" : request.meal;
  return { night: request, search: { filters: ["meal"] as const, drink: "pint", meal } };
}

function matchingOfferCost(
  entry: { title: string; terms: string },
  search: ReturnType<typeof offerCriteria>["search"],
  limit: number | null,
) {
  if (!search.filters.every(filter => matchesOfferFilter(entry, filter))) return null;
  if (search.meal && search.meal !== "meal" && !entry.title.toLowerCase().includes(search.meal)) return null;
  if (search.drink && search.drink !== "drink" && !entry.title.toLowerCase().includes(search.drink)) return null;
  if (search.drink === "pint" && /\b(?:half|halves|soft drinks?|third|two[ -]thirds)\b|½/i.test(entry.title)) return null;
  const { total } = offerFacts(entry);
  if (limit !== null && (total === null || total > limit)) return null;
  return total ?? Infinity;
}

async function offerSearch(ctx: AskToolContext, request: Extract<MenuSearch, { kind: "offer" | "evening" }>) {
  const { night, search } = offerCriteria(request);
  if (night && !night.meal) return eveningAnswer(ctx, night, []);
  const { query } = ctx;
  const place = location(ctx);
  const now = ctx.now ?? Date.now();
  if (/\b(?:vegan|veggie|vegetarian|plant[ -]based|halal|kosher|dietary|coeliac|celiac|(?:gluten|dairy|nut|lactose|egg|soy|wheat)[ -]free|free from)\b/i.test(query)) {
    return answer("whats_on", "I couldn’t confirm that dietary requirement from the published offer terms. Check with the pub.");
  }
  if (search.meal && (namesZeroBeer(query) || venueRequirementsInText(query).some(
    item => item.kind === "drink" && item.match.by === "brand",
  ))) return answer("whats_on", "I couldn’t confirm that specific drink with the meal.");
  const { dates, time } = offerWindow(query, now);
  if (/\b(?:late|midnight|noon|midday|after|before|until|till)\b/i.test(query) ||
      (!time && /\b\d{1,2}(?::\d{2}\s*(?:am|pm)?|\s*(?:am|pm))\b/i.test(query))) {
    return answer("whats_on", "I couldn’t confirm a deal for that time. Try a specific time, such as at 7pm.");
  }
  const limit = night ? null : budget(query);
  const matches: { card: AskCard; total: number }[] = [];
  for (const pub of publishedOffers) {
    if (ctx.excludeVenueIds?.has(pub.venueId) || !place.matches(pub, pub.area, pub.town)) continue;
    for (const date of dates) {
      const timed = slotsForVisit(pub, date, time ?? "", now).map(slot => ({ ...slot, when: offerTimeLabel(slot, now) }));
      const daily = time ? [] : dayDealsForVisit(pub, date, now).map(deal => ({ ...deal, when: `${offerDayName(date, now)} · Hours unconfirmed` }));
      const entries = [...timed, ...daily];
      for (const entry of entries) {
        const total = matchingOfferCost(entry, search, limit);
        if (total === null) continue;
        matches.push({ total, card: {
          key: pub.venueId, venueId: pub.venueId, title: pub.name, place: pub.area, price: null,
          note: [entry.title, entry.when, entry.terms].join(" · "),
          provenance: { kind: "whats-on", label: pub.name, url: entry.source },
        } });
      }
    }
  }
  if (night) return eveningAnswer(ctx, night, matches);
  const cards: AskCard[] = [];
  for (const { card } of matches.sort((a, b) => a.total - b.total)) {
    if (!cards.some(other => other.venueId === card.venueId)) cards.push(card);
    if (cards.length === 4) break;
  }
  await checkPlanActions(cards, ctx.cityId);
  const day = offerDayName(dates[0]!, now);
  const scope = dates.length > 1 ? "over the next seven days" : day === "Today" || day === "Tomorrow" ? day.toLowerCase() : `on ${day}`;
  const note = search.filters.includes("noMinimum") ? " I only count offers that explicitly rule out a minimum spend."
    : search.filters.includes("noDeposit") ? " I only count offers that explicitly rule out a deposit." : "";
  return answer("whats_on", cards.length
    ? `Published offers ${place.label} ${scope}. Terms apply to each offer. Check availability with the pub.`
    : `I couldn’t confirm a matching offer ${place.label} ${scope}.${note}`, cards);
}

export async function answerMenuSearch(ctx: AskToolContext, search: MenuSearch) {
  const tool = search.kind === "alcoholFree" || search.kind === "quality" || search.kind === "order" ? "venue_drinks" : "whats_on";
  if (ctx.cityId !== "london") return answer(tool, "I can’t check these listings in this city.");
  try {
    if (search.kind === "order") return await orderAnswer(ctx, search);
    if (search.kind === "quality") return await ratedBeer(ctx);
    if (search.kind === "room") return await roomHire(ctx);
    if (search.kind === "table") return answer("whats_on", "Check the pub’s latest table reports below. Only the pub can confirm your booking.");
    return search.kind !== "alcoholFree" ? await offerSearch(ctx, search) : await alcoholFree(ctx, search);
  } catch {
    return answer(tool, "I couldn’t check the published listings just now.", [], true);
  }
}
