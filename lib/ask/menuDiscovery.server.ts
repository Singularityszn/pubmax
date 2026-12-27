import "server-only";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { detectOfferArea, detectWhatsOnIntent } from "@/lib/concierge/whatsOn";
import { haystackMatchesBrand } from "@/lib/drinkBrands";
import { haversineKm } from "@/lib/haversine";
import { namesZeroBeer } from "@/lib/nonAlcoholicDrinks";
import { matchesOfferFilter, offerFacts } from "@/lib/offerFacts";
import { dayDealsForVisit, offerDayName, offerDays, offerTimeLabel, slotsForVisit } from "@/lib/operatorOffers";
import { palPlaceInQuery } from "@/lib/palPlaces";
import { publishedOffers } from "@/lib/publishedOffers";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { isNonPublicVenue } from "@/lib/venueKindFilters";
import { linkedPlanPubId } from "@/lib/venuePlanDoor";
import { alcoholFreeFormat, type MenuSearch } from "./menuDiscovery";
import { clockTime } from "./timedOffers.server";
import type { AskToolContext } from "./toolContract";
import type { AskCard, AskResponseBody } from "./types";

type Point = { lat: number; lng: number };

function location(ctx: AskToolContext) {
  const text = ctx.query.replace(/\bwalk[ -]?ins?\b/gi, "").replace(/\bin (?:a )?(?:cans?|bottles?)\b/gi, "");
  const area = detectOfferArea(text);
  const namedPlace = palPlaceInQuery(text);
  const centre = ctx.nearReader ?? namedPlace;
  const matches = (point: Point, ...names: string[]) => {
    if (centre) return haversineKm([centre.lng, centre.lat], [point.lng, point.lat]) <= 1.5;
    const target = area ?? "London";
    return names.some((name) => name.toLowerCase() === target.toLowerCase());
  };
  return { matches, label: ctx.nearReader ? "near you" : namedPlace ? `near ${namedPlace.name}` : `in ${area ?? "London"}` };
}

function budget(query: string) {
  const match = query.match(/\b(under|below|less than|up to|max(?:imum)?)\s*(?:£\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*(?:quid|pounds?))\b/i);
  if (!match) return null;
  return Math.round(Number(match[2] ?? match[3]) * 100) - (/under|below|less/i.test(match[1]!) ? 1 : 0);
}

function answer(tool: "venue_drinks" | "whats_on", message: string, cards: AskCard[] = [], degraded = false): AskResponseBody {
  return { answer: message, cards, proposals: [], sources: cards.flatMap(c => c.provenance ? [c.provenance] : []),
    status: degraded ? "degraded" : "ready", toolsUsed: [tool] };
}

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

async function offerSearch(ctx: AskToolContext, search: Extract<MenuSearch, { kind: "offer" }>) {
  const { query } = ctx;
  const place = location(ctx);
  const now = ctx.now ?? Date.now();
  const weekday = detectWhatsOnIntent("deals " + query)?.weekday;
  const days = offerDays(now);
  const dates = weekday !== undefined ? days.filter(date => new Date(date).getUTCDay() === weekday)
    : /\btomorrow\b/i.test(query) ? days.slice(1, 2)
    : /\b(?:today|tonight|now|at \d)/i.test(query) ? days.slice(0, 1) : days;
  const time = clockTime(query, now);
  const limit = budget(query);
  const matches: { card: AskCard; total: number }[] = [];
  for (const pub of publishedOffers) {
    if (ctx.excludeVenueIds?.has(pub.venueId) || !place.matches(pub, pub.area, pub.town)) continue;
    for (const date of dates) {
      const timed = slotsForVisit(pub, date, time ?? "", now).map(slot => ({ ...slot, when: offerTimeLabel(slot, now) }));
      const daily = time ? [] : dayDealsForVisit(pub, date, now).map(deal => ({ ...deal, when: `${offerDayName(date, now)} · Hours unconfirmed` }));
      const entries = [...timed, ...daily];
      for (const entry of entries) {
        if (!search.filters.every(filter => matchesOfferFilter(entry, filter))) continue;
        if (search.meal && search.meal !== "meal" && !entry.title.toLowerCase().includes(search.meal)) continue;
        if (search.drink && search.drink !== "drink" && !entry.title.toLowerCase().includes(search.drink)) continue;
        const { total } = offerFacts(entry);
        if (limit !== null && (total === null || total > limit)) continue;
        matches.push({ total: total ?? Infinity, card: {
          key: pub.venueId, venueId: pub.venueId, title: pub.name, place: pub.area, price: null,
          note: [entry.title, entry.when, entry.terms].join(" · "),
          provenance: { kind: "whats-on", label: pub.name, url: entry.source },
        } });
      }
    }
  }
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
  const tool = search.kind === "offer" ? "whats_on" : "venue_drinks";
  if (ctx.cityId !== "london") return answer(tool, "I can’t check these listings in this city.");
  try {
    return search.kind === "offer" ? await offerSearch(ctx, search) : await alcoholFree(ctx, search);
  } catch {
    return answer(tool, "I couldn’t check the published listings just now.", [], true);
  }
}
