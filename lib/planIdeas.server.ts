import "server-only";

import { randomUUID } from "node:crypto";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { evaluateOpenState } from "@/lib/busyness";
import { activityMentions, requirementProof, venueRequirementsInText } from "@/lib/concierge/requirements";
import { cultureCrawlChipQuery, type CultureOpenerDTO } from "@/lib/cultureCrawl";
import type { PlanGenerationPreparation } from "@/lib/planGeneration.server";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import type { PlanRouteTotals } from "@/lib/planIntelligence";
import { planGeographyContains } from "@/lib/planGeography.server";
import { planDietaryMenuWarning, planNearStationName } from "@/lib/planGenerationRanking";
import { ideaAccessNeeds, ideaWalkLimit, isMysteryAsk, PLAN_IDEA_LABELS, type PlanIdea, type PlanIdeaKind } from "@/lib/planIdeas";
import { createPlanIntakeDraft, planIntakeHandoff, PLAN_ACCESSIBILITY_NEEDS, skipRemainingPlanIntake } from "@/lib/planIntake";
import { PLAN_STOP_MINUTES } from "@/lib/planRouteOptimizer";
import { normalizePlanStopCount } from "@/lib/planStopCount";
import { loadWebsiteAmenitiesByVenue } from "@/lib/pubWebsiteAmenityEvidence.server";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type Candidate = PlanGenerationPreparation["candidates"][number];
type Activity = "darts" | "pool" | "garden" | "stories" | "sports";
type Route = {
  stops: { venueId: string; walkingMinutesFromPrevious: number | null }[];
  routeTotals: PlanRouteTotals;
  budgetSummary: { estimatedPerPersonPence: number | null };
  cultureOpener?: CultureOpenerDTO;
};

const CULTURE = {
  gallery: { chip: "gallery-pint", kind: "gallery" },
  sights: { chip: "sights-quiet", kind: "sight" },
  river: { chip: "river-historic", kind: "riverside" },
  market: { chip: "market-kebab", kind: "market" },
} as const;
type CultureIdea = (typeof CULTURE)[keyof typeof CULTURE];

const ACTIVITIES = [
  ["sports", /\bsports? (?:bar|pub)s?\b/],
  ["games", /\b(?:pub games|games night)\b/],
  ["gallery", /\b(?:gallery|galleries|museums?)\b/],
  ["river", /\b(?:river|riverside|thames)\b/],
  ["market", /\bmarkets?\b/],
  ["sights", /\bsights?\b/],
  ["stories", /\b(?:historic|pubs? with a story)\b/],
] as const;

function activityChoices(query: string, requirements: ReturnType<typeof venueRequirementsInText>) {
  const mentions = activityMentions(query, ACTIVITIES);
  const selected = new Set<PlanIdeaKind | "games">();
  const excluded = new Set<PlanIdeaKind>();
  for (const { kind, exclusion } of mentions) {
    if (exclusion === "unclear") return unavailable("We can’t confirm that exclusion. Try naming what you’d like to do.");
    if (!exclusion) selected.add(kind);
    else if (kind === "games") excluded.add("pool").add("darts");
    else excluded.add(kind);
  }
  for (const { kind, excluded: omit } of requirements) {
    if (kind === "garden" || kind === "darts" || kind === "pool") (omit ? excluded : selected).add(kind);
  }
  if (selected.size > 1 && !/\bor\b/i.test(query)) {
    return unavailable("We can check one activity at a time. Pick one, or ask for pool or darts.");
  }
  const requested = [...selected].flatMap<PlanIdeaKind>(kind => kind === "games" ? ["pool", "darts"] : [kind]);
  if (requested.length && requested.every(kind => excluded.has(kind))) return unavailable("Pick an activity you haven’t ruled out.");
  return { requested, excluded };
}

async function activityPubs(input: PlanGenerationPreparation, candidates: Candidate[]) {
  const websiteAmenities = input.cityId === "london" ? await loadWebsiteAmenitiesByVenue().catch(() => null) : null;
  const evidence = { now: input.requestNow, websiteAmenities, pricedDrinks: null, quizListings: null };
  const ids: Record<Activity, Set<string>> = { pool: new Set(), darts: new Set(), garden: new Set(), stories: new Set(), sports: new Set() };
  const food = input.context.foodNeeds.includes("food") && !/\b(?:no|without) food\b/i.test(input.query) ? new Set<string>() : undefined;
  for (const { venue } of candidates) {
    for (const kind of ["darts", "pool", "garden"] as const) {
      if (requirementProof(venue, { kind }, evidence)) ids[kind].add(venue.id);
    }
    if (venue.hasStory) ids.stories.add(venue.id);
    if (venue.amenities.liveSports) ids.sports.add(venue.id);
    if (venue.amenities.food) food?.add(venue.id);
  }
  return { ids, evidence, food };
}

function rankIdea(candidates: Candidate[], kind: PlanIdeaKind, activity?: ReadonlySet<string>) {
  return candidates.flatMap(candidate => {
    const { venue, pintPriceEvidence } = candidate;
    if (kind === "value" && !pintPriceEvidence?.pence) return [];
    const boost = kind === "value" ? -pintPriceEvidence!.pence! / 50
      : kind === "catchUp" ? (venue.amenities.liveMusic || venue.amenities.liveSports ? -4 : 0)
      : activity?.has(venue.id) ? 8 : 0;
    return [{ ...candidate, score: candidate.score + boost }];
  }).sort((a, b) => b.score - a.score);
}

async function closedAtVisit(stops: Route["stops"], start: string | undefined) {
  if (!start) return [];
  let cursor = Date.parse(start);
  const checks = stops.map(async stop => {
    cursor += (stop.walkingMinutesFromPrevious ?? 0) * 60_000;
    const arrival = cursor;
    cursor += PLAN_STOP_MINUTES * 60_000;
    const departure = cursor - 1;
    const venue = await getVenueDetail(stop.venueId);
    return [arrival, departure].some(time => evaluateOpenState({ now: new Date(time), openingHours: venue?.openingHours }) === false)
      ? stop.venueId : null;
  });
  return (await Promise.all(checks)).filter(id => id !== null);
}

function unavailable(message: string) {
  return publicApiError(message, "GROUNDED_CONSTRAINTS_UNSATISFIED", 422);
}

function venueMatches({ context, naLensPrices, dryRoundListed }: PlanGenerationPreparation, candidate: Candidate) {
  const { venue, selectedDrinkPrice } = candidate;
  if (isVerifiedClosedVenue(venue.id)) return false;
  if (context.transportConstraints.includes("tube") && !planNearStationName(venue.lat, venue.lng)) return false;
  if (context.atmosphere.includes("quiet") && (venue.amenities.liveMusic || venue.amenities.liveSports)) return false;
  if (context.zeroProof && !naLensPrices.has(venue.id) && !dryRoundListed?.has(venue.id) && !selectedDrinkPrice) return false;
  return true;
}

function ideaOrder(input: PlanGenerationPreparation, requested: PlanIdeaKind[], canVisit: boolean): PlanIdeaKind[] {
  if (requested.length) return requested;
  const { context, operationKey, query } = input;
  const options: PlanIdeaKind[] = context.atmosphere.includes("quiet") ? ["catchUp"] : ["pool", "darts"];
  if (canVisit && context.daypart === "daytime") options.push("gallery", "market");
  const active = /\b(?:something active|active night|on our feet|(?:don['’]?t|do not|without|avoid|not) .{0,48}sitting down|not just (?:sit|drink))\b/i.test(query);
  if (!active) options.push("garden", "stories");
  if (canVisit) options.push("sights", "river");
  if (active) options.push("stories");
  // Each new request can lead with a different activity. Retries keep the same order.
  if (isMysteryAsk(query) && !context.atmosphere.includes("quiet")) {
    options.push(...options.splice(0, operationKey.charCodeAt(operationKey.length - 1) % options.length));
  }
  if (!active) {
    if (planUsesPintPrices(context)) options.push("value");
    options.push("catchUp");
  }
  return options;
}

function matchesOpener(input: PlanGenerationPreparation, route: Route, culture: CultureIdea) {
  const point = route.cultureOpener?.waypoint;
  if (!point || point.kind !== culture.kind) return false;
  const [lng, lat] = point.coordinates;
  if (!planGeographyContains(input.area, input.context.areaFocus, { lat, lng })) return false;
  if (point.kind !== "gallery") return true;
  if (/\bmuseums?\b/i.test(input.query)) return /\bmuseum\b/i.test(point.name);
  return !/\b(?:gallery|galleries)\b/i.test(input.query) || /\b(?:gallery|galleries)\b/i.test(point.name);
}

function matchesRoute(input: PlanGenerationPreparation, route: Route, remaining: Set<string>, culture: CultureIdea | undefined, maxWalk?: number) {
  return (!culture || matchesOpener(input, route, culture))
    && route.stops.every(stop => remaining.has(stop.venueId))
    && (maxWalk === undefined || route.routeTotals.estimatedWalkingMinutes <= maxWalk);
}

function ideaRules(input: PlanGenerationPreparation) {
  const { query, context, intake } = input;
  const needs = new Set([...context.accessibility, ...(intake?.handoff.accessibilityNeeds ?? []), ...ideaAccessNeeds(query)]);
  const access = PLAN_ACCESSIBILITY_NEEDS.flatMap(({ id }) => needs.has(id) ? [id] : []);
  if (access.length !== needs.size) return unavailable("We can’t check that access request. Choose an access option in Plan.");
  const stopCount = normalizePlanStopCount(context.stopCount);
  if (isMysteryAsk(query) && stopCount < 2) return unavailable("Choose at least two stops for a mystery night.");
  const requirements = venueRequirementsInText(query);
  if (requirements.some(item => item.kind === "wetherspoon" || item.unclear)) {
    return unavailable("We can’t confirm that exclusion. Try naming what you’d like to do.");
  }
  if (requirements.some(item => item.kind === "quiz" && !item.excluded)
      || /\b(?:live music|karaoke|open mic|pub quizzes|gigs?|comedy night)\b/i.test(query)) {
    return unavailable("Check the dates in Vibes. Pick a listed event and choose Plan this.");
  }
  const choices = activityChoices(query, requirements);
  if (choices instanceof Response) return choices;
  const maxWalkMinutes = ideaWalkLimit(query);
  const canVisit = !access.length && maxWalkMinutes === undefined && !context.transportConstraints.includes("tube");
  return { access, stopCount, requirements, ...choices, maxWalkMinutes, canVisit };
}

function matchingPubs(candidates: Candidate[], requirements: ReturnType<typeof venueRequirementsInText>,
  { ids, evidence }: Awaited<ReturnType<typeof activityPubs>>, excluded: Set<PlanIdeaKind>) {
  const pubs = new Set(candidates.filter(({ venue }) => requirements.every(item => {
    if (item.kind === "drink" || item.kind === "wetherspoon") return true;
    if (item.excluded) return !requirementProof(venue, { kind: item.kind }, evidence);
    return (item.kind !== "dogs" && item.kind !== "outdoor-seating") || requirementProof(venue, item, evidence);
  })).map(({ venue }) => venue.id));
  for (const kind of excluded) {
    if (!Object.hasOwn(ids, kind)) continue;
    for (const id of ids[kind as Activity]) pubs.delete(id);
  }
  return pubs;
}

function generationIntake(input: PlanGenerationPreparation) {
  return input.intake ?? {
    handoff: planIntakeHandoff(skipRemainingPlanIntake(createPlanIntakeDraft())),
    exactNightArea: null, unsupportedPatch: null, routeWindow: null,
  };
}

/** Only an organiser's chosen first pub may repeat across the three previews. */
export async function generatePlanIdeas<T extends Route>(input: PlanGenerationPreparation,
  generate: (request: PlanGenerationPreparation, cultureQuery: string) => Promise<T | Response>) {
  const rules = ideaRules(input);
  if (rules instanceof Response) return rules;
  const { access, stopCount, requirements, requested, excluded, maxWalkMinutes, canVisit } = rules;
  const { context, anchor, area, intake } = input;
  const candidates = input.candidates.filter(candidate => venueMatches(input, candidate));
  const evidence = await activityPubs(input, candidates);
  const { ids: activities, food } = evidence;
  const remaining = matchingPubs(candidates, requirements, evidence, excluded);
  const ideas: (T & { idea: PlanIdea })[] = [];
  let refusal: Response | undefined;
  const base = generationIntake(input);
  const start = intake?.routeWindow?.startsAt ?? input.planStartIso;
  for (const kind of new Set(ideaOrder(input, requested, canVisit))) {
    if (ideas.length === 3 || remaining.size < stopCount) break;
    if (excluded.has(kind)) continue;
    const culture = Object.hasOwn(CULTURE, kind) ? CULTURE[kind as keyof typeof CULTURE] : undefined;
    if (culture && !canVisit) continue;
    const activityVenueIds = Object.hasOwn(activities, kind) ? activities[kind as Activity] : undefined;
    const cultureQuery = culture ? cultureCrawlChipQuery(culture.chip) : "";
    const eligible = candidates.filter(({ venue }) => remaining.has(venue.id));
    const requiredVisits = [activityVenueIds, food].filter(ids => ids !== undefined);
    if (requiredVisits.some(ids => !eligible.some(({ venue }) => ids.has(venue.id)))) continue;
    const result = await generate({
      ...input,
      context: { ...context, accessibility: access },
      operationKey: ideas.length ? `create-${randomUUID()}` : input.operationKey,
      candidates: rankIdea(eligible, kind, activityVenueIds),
      intake: { ...base, idea: { maxWalkMinutes, requiredVisits, withFood: Boolean(food),
        activityLabel: activityVenueIds && PLAN_IDEA_LABELS[kind].toLowerCase() } },
    }, cultureQuery);
    if (result instanceof Response) {
      if (result.status >= 500) return result;
      if (!result.ok) refusal = result;
      continue;
    }
    if (!matchesRoute(input, result, remaining, culture, maxWalkMinutes)) continue;
    const walkMinutes = result.routeTotals.estimatedWalkingMinutes;
    const closed = await closedAtVisit(result.stops, start);
    if (closed.length) {
      closed.forEach(id => remaining.delete(id));
      continue;
    }
    const position = activityVenueIds ? result.stops.findIndex(stop => activityVenueIds.has(stop.venueId)) : 0;
    const foodPosition = food && result.stops.findIndex(stop => food.has(stop.venueId));
    if (position < 0 || foodPosition === -1) continue;
    const legMinutes = result.stops.map(stop => stop.walkingMinutesFromPrevious);
    const menuWarning = planDietaryMenuWarning(input.dietaryMenu, result.stops.map(stop => stop.venueId))[0];
    const idea = { kind, position, foodPosition, menuWarning, walkMinutes, legMinutes, walkLimit: maxWalkMinutes, straightLine: result.routeTotals.distanceBasis === "straight-line",
      pricePence: result.budgetSummary.estimatedPerPersonPence, access };
    ideas.push({ ...result, idea });
    if (anchor?.venueIds || stopCount > 5) break;
    for (const stop of result.stops) if (stop.venueId !== anchor?.venueId) remaining.delete(stop.venueId);
  }
  const [primary, ...otherIdeas] = ideas;
  if (primary) return jsonNoStore({ ...primary, otherIdeas });
  if (refusal) return refusal;
  const wanted = requested.map(kind => PLAN_IDEA_LABELS[kind].toLowerCase()).join(" or ");
  return unavailable(`We couldn’t confirm ${wanted || "a route"} in ${area.name} with those choices. Try a different time or area.`);
}
