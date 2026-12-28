import "server-only";
import { beerForPrice } from "@/lib/beers";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { requirementCoverageGaps, requirementProofs, requirementScarcityLine, venueRequirementsInText } from "@/lib/concierge/requirements";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { groupSpaces } from "@/lib/groupSpaces";
import { mapSearchPostcode } from "@/lib/mapSearchIndex";
import { planBeerPrices } from "@/lib/planBeer.server";
import { MIN_VOTES_TO_SHOW } from "@/lib/ratings";
import { ratingsStore } from "@/lib/ratingsStore";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { isNonPublicVenue, isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { requirementContext } from "./requirementContext.server";
import { partySize, spendLimit, splitCost } from "./nightOrder";
import { menuAnswer, menuBudget, menuLocation } from "./menuMatching";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { venueMenuForInspector } from "@/lib/venueMenu";
import { listedBeerPintRow } from "@/lib/beerPintServing";
import { isDemoDrinkProvenance } from "@/lib/drinks";
import type { AskToolContext } from "./toolContract";
import type { AskCard } from "./types";

export async function ratedBeer(ctx: AskToolContext) {
  const place = menuLocation(ctx);
  const limit = menuBudget(ctx.query);
  const requirements = venueRequirementsInText(ctx.query);
  const named = await planBeerPrices(requirements, ctx.cityId, ctx.now);
  if (!named) return menuAnswer("venue_drinks", "Name one beer to compare its pint ratings.");
  const { beer, prices } = named;
  const context = await requirementContext(requirements, ctx, ctx.query, named);
  const candidates = (await loadConciergeVenues(ctx.cityId)).filter(venue => {
    const price = prices.get(venue.id)?.pence;
    return price != null && (limit === null || price <= limit) && !venue.promoted && !isNonPublicVenue(venue)
      && !ctx.excludeVenueIds?.has(venue.id) && place.matches(venue, venue.area, "London")
      && requirementProofs(venue, requirements, context) !== null;
  }).sort((a, b) => prices.get(a.id)!.pence! - prices.get(b.id)!.pence!);
  if (!candidates.length && requirements.some(item => item.kind !== "drink")) {
    return menuAnswer("venue_drinks", requirementScarcityLine({
      requirements, quizWhen: context.quizWhen, found: 0, within: place.label, coverageGaps: requirementCoverageGaps(requirements, context),
    }));
  }
  // Bound the menu reads and the number of refs in the ratings query.
  const shortlist = candidates.slice(0, 20);
  const rows = await Promise.all(shortlist.map(async venue => {
    const detail = await getVenueDetail(venue.id);
    if (!detail || detail.id !== venue.id) return null;
    const updates = await curatedVenuePriceUpdatesFor(detail);
    if (!updates) return null;
    const item = venueMenuForInspector(detail, updates.drink).find(drink => !drink.provenance.menuOnly
      && !isDemoDrinkProvenance(drink.provenance) && beerForPrice(drink.name)?.id === beer.id
      && listedBeerPintRow({ category: drink.category, servingSize: drink.servingSize, drinkLabel: drink.name })
      && Math.round(drink.priceGbp * 100) === prices.get(venue.id)?.pence);
    if (!item?.provenance.observedAt || !item.provenance.sourceUrl) return null;
    const { source, licence, observedAt, sourceUrl } = item.provenance;
    return { key: venue.id, title: venue.name, venueId: venue.id, place: venue.area, note: "", price: item.priceGbp,
      provenance: { kind: "published-menu", label: source, url: sourceUrl },
      menuEvidence: { kind: "published-menu", menu: "drink", category: "beer", currency: "GBP", serving: "pint",
        itemName: item.name, itemId: item.id, source, licence, observedAt, sourceUrl, availability: "unknown",
        caloriesKcal: null, caloriesProvenance: null, dietary: [], dietaryProvenance: null } } satisfies AskCard;
  }));
  const matches = rows.filter(card => card !== null);
  if (!matches.length && requirements.some(item => item.kind !== "drink")) {
    return menuAnswer("venue_drinks", `I found no confirmed menu price for a pint of ${beer.label} ${place.label} at a pub that meets all your requirements.`);
  }
  if (!matches.length) return menuAnswer("venue_drinks", `I couldn’t match a pint of ${beer.label} to a published menu ${place.label}.`);
  const votes = await ratingsStore().summaryFor("drink", matches.map(card => card.menuEvidence.itemId));
  const rated = matches.flatMap(card => {
    const score = votes[card.menuEvidence.itemId];
    if (!score?.shown || score.average === null || score.bayesian === null) return [];
    return [{ score: score.bayesian, card: { ...card, note: `${beer.label} · Pint · ${score.average.toFixed(1)}/5 from ${score.count} ratings` } }];
  }).sort((a, b) => b.score - a.score);
  const scope = candidates.length > shortlist.length ? " among the 20 lowest listed prices" : "";
  if (rated.length) return menuAnswer("venue_drinks", `Top-rated pints of ${beer.label} ${place.label}${scope}. Each has at least ${MIN_VOTES_TO_SHOW} ratings.`, rated.slice(0, 4).map(item => item.card));
  return menuAnswer("venue_drinks", `I couldn’t verify ${MIN_VOTES_TO_SHOW} ratings for a pint of ${beer.label} ${place.label}${scope}. Here are listed prices instead.`,
    matches.slice(0, 4).map(card => ({ ...card, note: `${beer.label} · Pint` })));
}

function hireCost(offer: { title: string; terms: string }, people: number | null, each: boolean, query: string) {
    const fee = offer.terms.match(/£(\d+) room hire charge/i);
    const buffet = offer.title.match(/£(\d+(?:\.\d\d)?) per person/i);
    const total = people && people <= 999 && fee && buffet ? Number(fee[1])*100 + people*Math.round(Number(buffet[1])*100) : null;
    const cost = each && total && people ? Math.ceil(total/people) : /buffet|total|all in/i.test(query) ? total : fee ? Number(fee[1])*100 : null;
  return { fee, total, cost };
}

export async function roomHire(ctx: AskToolContext) {
  const place = menuLocation(ctx);
  const cards: AskCard[] = [];
  const { amount: limit, each } = spendLimit(ctx.query);
  const people = partySize(ctx.query);
  for (const pick of groupSpaces) {
    if (limit !== null || ctx.excludeVenueIds?.has(pick.id) || isVerifiedClosedVenue(pick.id)) continue;
    const venue = await getVenueDetail(pick.id);
    if (!venue || venue.id !== pick.id || !isPublicRankablePub(venue) || mapSearchPostcode(venue.address) !== pick.postcode ||
        !place.matches({ lat: venue.latitude, lng: venue.longitude }, pick.area, venue.primaryBorough, "London")) continue;
    cards.push({ key: pick.id, venueId: pick.id, title: venue.name, place: pick.area, price: null,
      note: pick.reason + " Ask the pub about capacity and hire costs.",
      provenance: { kind: "whats-on", label: "View spaces", url: pick.source } });
  }
  const id = "venue-uk-w257241961";
  if (!ctx.excludeVenueIds?.has(id) && !isVerifiedClosedVenue(id)) {
    const branch = untimedBranchOffers(id);
    const offer = branch?.deals.find(row => /room hire charge/i.test(row.terms));
    const pub = await lookupUkBasePub(id);
    if (!offer) return menuAnswer("whats_on", "Check hire costs and availability directly with the pub.", cards);
    const { fee, total, cost } = hireCost(offer, people, each, ctx.query);
    if (pub.status === "ready" && pub.pub.id === id && isPublicRankablePub(pub.pub) && mapSearchPostcode(pub.pub.address) === "CO16 9JJ"
        && branch?.source && fee && place.matches(pub.pub, "Weeley", "Essex") && (limit === null || (cost !== null && cost <= limit))) {
      cards.push({ key: id, venueId: id, title: pub.pub.name, place: "Weeley", price: null,
        note: [total && people ? splitCost(total,people) : null, `${offer.title}. ${offer.terms}`].filter(Boolean).join(" · "), provenance: { kind: "whats-on", label: "Buffet terms", url: branch.source } });
    }
  }
  return menuAnswer("whats_on", cards.length ? `Group spaces ${place.label}. Check the date and group size with the pub.`
    : `Here are the latest room checks ${place.label}. Ask the pub about hire terms.`, cards);
}
