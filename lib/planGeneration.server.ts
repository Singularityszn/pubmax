import "server-only";

import { randomUUID } from "node:crypto";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { DEFAULT_CITY_ID, parseCityId, type CityId } from "@/lib/cities";
import { NO_ALCOHOL_DRINK_CATEGORIES } from "@/lib/communityPrice";
import { readCommunityPriceCategoryIndex } from "@/lib/communityPriceStore";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { formatGbp } from "@/lib/formatGbp";
import { firstHttps } from "@/lib/httpUrl";
import { haversineKm } from "@/lib/haversine";
import { nightAreaFocusCentre, planAreaName } from "@/lib/nightAreaFocus";
import { planGeographyContains } from "@/lib/planGeography.server";
import { CATEGORY_META } from "@/lib/drinks";
import {
	DRY_ROUND_ANCHOR_UNLISTED_LINE,
	DRY_ROUND_UNREAD_LINE,
	dryRoundListedPrices,
	dryRoundSelection,
	dryRoundTooFewLine,
	isDryRoundAsk,
	type DryRoundAlcoholFree,
} from "@/lib/dryRound";
import { drinkLensCoverageNote, trustedDrinkLensPrices, trustedNoAlcoholLensPrices, type MapLensPrice } from "@/lib/mapExperienceLens";
import { loadListedAlcoholFreeRows } from "@/lib/nearCheapestAnything.server";
import {
	getNightArea,
	isNightAreaRouteReady,
	publicNightAreaCoverage,
	type NightArea,
} from "@/lib/nightAreas";
import { planDietaryNeeds, type NightContext } from "@/lib/nightPlanning";
import {
	canAffectRoute,
	claimsForEntity,
} from "@/lib/nightSignalClaims";
import { hasMealPriceConstraint, planPriceAmounts, planPriceLimits } from "@/lib/planPriceLimits";
import { isLimited } from "@/lib/pintDrops";
import { londonDateTimeInputFromIso, londonDateTimeInputToIso, londonNightsAhead } from "@/lib/planIntake";
import { planStartFromWords } from "@/lib/planWhen";
import { discardForeignInferredArea, nightAreaCityMismatchMessage, reconcilePlanContext } from "@/lib/planGenerationContext";
import { selectedDrinkPriceEvidenceForPrice } from "@/lib/planSelectedDrinkPriceEvidence";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { allowUnpricedPlanBeer, CHOOSE_ONE_BEER, mixedPlanBeers, planBeerPrices } from "@/lib/planBeer.server";
import { selectedPlanBeer } from "@/lib/planDrinkServing";
import { planPriceEvidenceForVenues } from "@/lib/planRouteEvidence.server";
import { fitsPintCeiling, type PlanPriceEvidence } from "@/lib/planRouteEvidence";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { planGenerationLimitKey } from "@/lib/planStarterAdmission.server";
import { normalizePlanStopCount } from "@/lib/planStopCount";
import { planRouteWindowEndIso, type ParsedPlanGenerationIntake } from "@/lib/planGenerationIntake";
import { planScoringDrinkCategory, scoreVenueForPlan } from "@/lib/planGenerationRanking";
import {
	parsePlanGenerationRequest,
	type PlanGenerationAnchor,
} from "@/lib/planGenerationRequest";
import {
	selectAnchoredPlanGenerationCandidates,
	type ScoredPlanCandidate,
} from "@/lib/planGenerationSelection.server";
import { planTemporalEvidence } from "@/lib/planGenerationTemporalEvidence";
import { mintPlanGroundingProofV2 } from "@/lib/planGrounding.server";
import type {
	PlanConstraintReport,
	PlanRouteTiming,
	SelectedGroundedPlanStop,
} from "@/lib/planRouteOptimizer";
import { planSigningPreflightResponse, planSigningUnavailableResponse } from "@/lib/planSigningHttp.server";
import { resolvePlanningAnchor } from "@/lib/planningAnchor.server";
import type { PlanningIntentSource } from "@/lib/planningIntent";
import { RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS } from "@/lib/supabase";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { loadServedWhatsOnListings } from "@/lib/whatsOnListings.server";
import { isNonPublicVenue } from "@/lib/venueKindFilters";
import { loadVenueMenuEnrichmentIndex } from "@/lib/venueMenuEnrichment";
import { loadBaselineWhatsOn } from "@/lib/whatsOnStore";
import { matchedWetherspoonsVenueIds } from "@/lib/wetherspoonsMatch.server";
import nightSignalSnapshot from "@/public/data/night_signals/latest.json";
import { cachedWeatherRecommendationSnapshot } from "@/lib/weatherRecommendationSnapshotMemo.server";
import { forecastForPlan } from "@/lib/weatherForecast.server";

let bundledWhatsOn: WhatsOnRow[] | null = null;

export async function loadPlanGenerationBaselineWhatsOn(now: number): Promise<WhatsOnRow[]> {
	return loadServedWhatsOnListings({
		bundled: (bundledWhatsOn ??= loadBaselineWhatsOn()),
		now,
	});
}

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
	return haversineKm([a.lng, a.lat], [b.lng, b.lat]);
}

type AnchoredRouteData<T extends ScoredPlanCandidate> = {
	chosen: T[];
	groundedStops: readonly SelectedGroundedPlanStop<T>[];
	groundedAlternatives: readonly (readonly SelectedGroundedPlanStop<T>[])[];
	groundedTiming: PlanRouteTiming;
	constraintReport: PlanConstraintReport;
	accessibilityEnforced: boolean;
	anchorContext: { anchorVenueId: string; anchorSource: PlanningIntentSource };
};

/**
 * Preflight the accepted anchor and run the anchor-pinned optimizer. Returns a
 * ready Response for the conflict and one-Stop anchor-only outcomes, or the
 * grounded route data for the shared three-Stop response assembly.
 */
export async function runAnchoredGeneration<T extends ScoredPlanCandidate & { selectedDrinkPrice?: MapLensPrice | null }>(params: {
	cityId: CityId;
	anchor: PlanGenerationAnchor;
	candidates: readonly T[];
	excludedCandidates: readonly T[];
	context: NightContext;
	intake: ParsedPlanGenerationIntake | null;
	requestNow: number;
	operationKey: string;
	area: NightArea;
	coverage: ReturnType<typeof publicNightAreaCoverage>;
	/** A dry round's listed alcohol-free prices, by pub (lib/dryRound.ts). */
	dryRoundListed?: ReadonlyMap<string, unknown> | null;
	beerPriceGap?: string;
}): Promise<{ done: Response } | { route: AnchoredRouteData<T> }> {
	const { cityId, anchor, context, intake, requestNow, operationKey, area, coverage } = params;
	const requestedVenueIds = anchor.venueIds?.map(canonicalBundledVenueId);
	const candidates = requestedVenueIds
		? params.candidates.filter(({ venue }) => requestedVenueIds.includes(venue.id))
		: params.candidates;
	const nightArea = { id: area.slug, ...coverage };
	const anchorConflict = (reason: string, message: string): { done: Response } => ({
		done: jsonNoStore({
			grounded: false,
			outcome: "anchor-conflict",
			anchored: true,
			routeReady: false,
			stops: [],
			reason,
			message,
			operationKey,
			nightArea,
		}, { status: 200 }),
	});

	const anchorResolution = await resolvePlanningAnchor({
		cityId,
		venueId: anchor.venueId,
		startsAt: anchor.startsAt,
		acceptedArea: anchor.acceptedArea,
		now: requestNow,
	});
	if (anchorResolution.status === "conflict") {
		return anchorConflict(anchorResolution.code, anchorResolution.message);
	}
	const anchorVenueId = anchorResolution.canonical.venueId;
	// A kept pub with no listed alcohol-free price cannot open a dry round, and
	// the reader is told which rule refused it rather than "right now".
	if (params.dryRoundListed && !params.dryRoundListed.has(anchorVenueId)) {
		return anchorConflict("DRY_ROUND_ANCHOR_UNLISTED", DRY_ROUND_ANCHOR_UNLISTED_LINE);
	}
	if (params.beerPriceGap) return anchorConflict("ANCHOR_ROUTE_CONFLICT", params.beerPriceGap);
	const excludedAnchor = params.excludedCandidates.find(({ venue }) => venue.id === anchorVenueId);
	const selection = await selectAnchoredPlanGenerationCandidates(
		excludedAnchor ? [excludedAnchor, ...candidates] : candidates,
		context,
		intake,
		requestNow,
		anchorVenueId,
	);
	if (!selection.ok) {
		// ANCHOR_MISSING can hide the reader-facing case the vocabulary already
		// names: the kept pub resolved, but it sits outside the scope the request
		// asked for, so it was never a candidate. Say so, and name the area.
		const anchorPoint = anchorResolution.canonical.coordinates;
		const outsideScope = selection.reason === "ANCHOR_MISSING" && anchorPoint
			&& !planGeographyContains(area, context.areaFocus, anchorPoint);
		return anchorConflict(
			outsideScope ? "ANCHOR_AREA_CONFLICT" : "ANCHOR_ROUTE_CONFLICT",
			outsideScope
				? `That pub sits outside ${planAreaName(area.name, context.areaFocus)}. Release it, or keep it and ask for ${anchorResolution.display.areaName ?? "its own area"} instead.`
				: selection.message,
		);
	}
	if (anchor.venueIds && (candidates.length !== anchor.venueIds.length
		|| context.stopCount !== anchor.venueIds.length || selection.outcome === "anchor-only")) {
		return anchorConflict("ANCHOR_ROUTE_CONFLICT", "Some listed pubs cannot join this crawl. Review the list and try again.");
	}
	if (selection.outcome === "anchor-only") {
		let anchorOnlyProof: string;
		try {
			anchorOnlyProof = mintPlanGroundingProofV2({
				routeVenueIds: [anchor.venueId],
				allowedVenueIds: [anchor.venueId],
				anchorVenueId: anchor.venueId,
				anchorSource: anchor.source,
				outcome: "anchor-only",
				operationKey,
			}, requestNow);
		} catch (error) {
			const unavailable = planSigningUnavailableResponse(error);
			if (unavailable) return { done: unavailable };
			throw error;
		}
		const stop = selection.anchor;
		return { done: jsonNoStore({
			// A grounded one-Stop draft: the accepted Venue is kept as Stop 1 and
			// never emits plan_accepted (routeReady stays false until three Stops).
			grounded: true,
			outcome: "anchor-only",
			anchored: true,
			routeReady: false,
			reason: "ANCHOR_COMPANIONS_INSUFFICIENT",
			anchorVenueId: anchor.venueId,
			anchorSource: anchor.source,
			groundingProof: anchorOnlyProof,
			operationKey,
			inferredContext: context,
			nightArea,
			stops: [{
				venueId: anchor.venueId,
				venueName: stop.venueName,
				position: 0,
				estimatedPintPricePence: planUsesPintPrices(context) ? stop.price.pence : null,
				priceEvidence: planUsesPintPrices(context) ? stop.price : null,
				selectedDrinkPriceEvidence: selectedDrinkPriceEvidenceForPrice(selection.anchorValue.selectedDrinkPrice, context),
				accessEvidence: stop.access,
				constraintFlags: stop.constraintFlags,
				operationalEvidence: {
					openingAtVisit: stop.opening.state,
					openingSource: stop.opening.source,
					visitWindow: null,
					transportBasis: "compact-straight-line",
				},
				provenance: [
					{ kind: "venue_dataset", label: `PUBMAXX venue record for ${stop.venueName}` },
				],
				alternatives: [],
			}],
		}, { status: 200 }) };
	}
	return { route: {
		chosen: selection.chosen,
		groundedStops: selection.selection.stops,
		groundedAlternatives: selection.selection.alternatives,
		groundedTiming: selection.selection.timing,
		constraintReport: selection.selection.constraintReport,
		accessibilityEnforced: selection.accessibilityEnforced,
		anchorContext: { anchorVenueId: anchor.venueId, anchorSource: anchor.source },
	} };
}

type PlanGenerationCandidate = ScoredPlanCandidate & {
	distance: number;
	tonightEvents: WhatsOnRow[];
	reasons: string[];
	selectedDrinkPrice: MapLensPrice | null;
	pintPriceEvidence: PlanPriceEvidence | null;
};

type PlanGenerationPreparation = {
	requestNow: number;
	operationKey: string;
	query: string;
	intake: ParsedPlanGenerationIntake | null;
	context: NightContext;
	reconciled: ReturnType<typeof reconcilePlanContext>;
	cityId: CityId;
	area: NightArea;
	routeReady: boolean;
	coverage: ReturnType<typeof publicNightAreaCoverage>;
	planningWeather: ReturnType<typeof planTemporalEvidence>["weather"];
	reviewedSignalClaims: ReturnType<typeof planTemporalEvidence>["signalClaims"];
	naLensPrices: ReturnType<typeof trustedNoAlcoholLensPrices>;
	drinkPriceCoverageNote: string | null;
	beerPriceGap?: string;
	/** The first dietary word named, and the pubs that publish a menu link. */
	dietaryMenu: { need: string; menuLinkVenueIds: ReadonlySet<string> } | null;
	/**
	 * A dry round's listed alcohol-free prices by pub, or null when the ask is
	 * not a dry round. Every candidate below is in it when it is set.
	 */
	dryRoundListed: ReadonlyMap<string, DryRoundAlcoholFree> | null;
	candidates: PlanGenerationCandidate[];
	excludedCandidates: PlanGenerationCandidate[];
	anchor: PlanGenerationAnchor | null;
};

/**
 * The pub-route generator has no menu-item or nutrition proof, so a meal price
 * or a calorie count is refused. A dietary word is not: it degrades to a
 * preference for pubs that publish a menu link and a warning
 * (planDietaryNeeds, planDietaryMenuWarning).
 */
function requiresMenuEvidence(query: string, foodNeeds: readonly string[]): boolean {
	const foodRequests = [query, ...foodNeeds];
	const requiresNutrition = foodRequests.some((foodRequest) => /(?:\b|\d)(?:calories?|kcals?|kilocalories?)\b/i.test(foodRequest));
	const requiresMealPrice = hasMealPriceConstraint(query)
		|| foodNeeds.some((value) => hasMealPriceConstraint(value, true));
	return requiresNutrition || requiresMealPrice;
}

/** Add every dietary word named to foodNeeds, and return them in order. */
function withDietaryNeeds(query: string, context: NightContext): string[] {
	const needs = planDietaryNeeds(query, ...context.foodNeeds);
	for (const need of needs) if (!context.foodNeeds.includes(need)) context.foodNeeds.push(need);
	return needs;
}

/** Venue ids whose curated record carries a safe https menu link. */
async function menuLinkVenueIds(): Promise<ReadonlySet<string>> {
	const index = await loadVenueMenuEnrichmentIndex();
	const ids = new Set<string>();
	for (const [venueId, record] of index) {
		if (firstHttps(record.menuUrl)) ids.add(venueId);
	}
	return ids;
}

function applyStrictestRouteBudget(
	reconciled: ReturnType<typeof reconcilePlanContext>,
	routeBudgetPence: number | null,
): void {
	const { context } = reconciled;
	if (routeBudgetPence !== null
		&& (context.budgetLimitPence === null || routeBudgetPence < context.budgetLimitPence)) {
		context.budgetLimitPence = routeBudgetPence;
		reconciled.fieldSources.budgetLimitPence = "context";
		reconciled.reasons = reconciled.reasons.filter(({ field }) => field !== "budgetLimitPence");
		reconciled.reasons.push({
			field: "budgetLimitPence",
			evidence: formatGbp(routeBudgetPence / 100),
			explanation: "Applied the strictest requested route budget.",
		});
	}
}

function planCandidateGeography(context: NightContext, area: NightArea) {
	// Stops, swap options and extra stops use the same focus and distance origin.
	const focus = context.areaFocus ?? null;
	return { focus, origin: focus ? nightAreaFocusCentre(focus) : area.centre };
}

type RouteWindow = ParsedPlanGenerationIntake["routeWindow"];

/** A start without a preset uses the same open-ended window as the intake. */
function startWindow(start: string | undefined): RouteWindow {
	const endsAt = start ? planRouteWindowEndIso(null, start) : null;
	return start && endsAt ? { startsAt: start, endsAt } : null;
}

/** True when the start belongs to a later night, so what is on tonight says nothing about it. */
function startsLaterNight(start: string | undefined, now: number): boolean {
	const local = start ? londonDateTimeInputFromIso(start) : null;
	return local !== null && (londonNightsAhead(local, new Date(now))?.nights ?? 0) > 0;
}

async function loadPlanWeather(area: NightArea, now: number, window: RouteWindow) {
	if (area.cityId !== "london") return { weatherSnapshot: null };
	if (!window) return { weatherSnapshot: await cachedWeatherRecommendationSnapshot(now) };
	return { weatherSnapshot: null, scheduledWeather: await forecastForPlan(area.slug, now, window) };
}

export async function preparePlanGeneration(
	request: Request,
	requestNow: number = Date.now(),
): Promise<{ response: Response } | { prepared: PlanGenerationPreparation }> {
	const parsedRequest = await parsePlanGenerationRequest(request, new Date(requestNow));
	if (!parsedRequest.ok) {
		return { response: publicApiError(parsedRequest.message, parsedRequest.code, parsedRequest.status) };
	}
	const { query, context: contextPatch, intake } = parsedRequest.value;
	const signingUnavailable = planSigningPreflightResponse();
	if (signingUnavailable) return { response: signingUnavailable };
	const operationKey = parsedRequest.value.operationKey ?? `create-${randomUUID()}`;
	const limiterKey = planGenerationLimitKey(request);
	if (await isLimited(limiterKey, limiterKey, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS)) {
		return { response: publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true }) };
	}
	if (intake?.unsupportedPatch) {
		return { response: publicApiError(
			"We can't plan a route there yet.",
			"NIGHT_PATCH_UNSUPPORTED",
			422,
			{ details: { patchId: intake.unsupportedPatch } },
		) };
	}
	if (!query && !contextPatch && !intake?.exactNightArea) {
		return { response: publicApiError(
			"Say where, how many and what budget, or add a time, group and area.",
			"NIGHT_CONTEXT_REQUIRED",
			400,
		) };
	}
	// The map planner and AI apps send the words alone, so the night they name is read here.
	const wordsStart = parsedRequest.value.planStartIso || intake?.routeWindow ? null : planStartFromWords(query, new Date(requestNow));
	const planStartIso = parsedRequest.value.planStartIso ?? (wordsStart ? londonDateTimeInputToIso(wordsStart) ?? undefined : undefined);
	const reconciled = reconcilePlanContext(query, contextPatch, intake, new Date(requestNow), planStartIso);
	const context = reconciled.context;
	// A dry round's night is alcohol-free, and below, only a pub that lists an
	// alcohol-free price may be one of its stops.
	applyDryRoundNight(query, reconciled);
	if (requiresMenuEvidence(query, context.foodNeeds)) {
		return { response: publicApiError(
			"We can't check meal prices, diets or calories here. Use the food map to see menus.",
			"MEAL_CONSTRAINTS_UNSUPPORTED",
			422,
		) };
	}
	const dietaryNeeds = withDietaryNeeds(query, context);
	const cityId = parsedRequest.value.cityId !== null ? parseCityId(parsedRequest.value.cityId) : DEFAULT_CITY_ID;
	if (!cityId) {
		return { response: publicApiError("Choose a city.", "CITY_INVALID", 400) };
	}
	const missingAreaError = discardForeignInferredArea(reconciled, cityId);
	if (!context.nightArea) {
		return { response: publicApiError(missingAreaError.error, missingAreaError.code, 422) };
	}
	const requirements = contextPatch?.beerId === null ? [] : venueRequirementsInText(query);
	if (planUsesPintPrices(context) && mixedPlanBeers(requirements)) {
		return { response: publicApiError(
			CHOOSE_ONE_BEER,
			"DRINK_PRICE_CONSTRAINTS_UNSUPPORTED",
			422,
		) };
	}
	const priceInputs = [query, ...context.foodNeeds];
	if (priceInputs.some((value) => planPriceAmounts(value).some(({ drink }) =>
		drink && (!drink.supported || !planUsesPintPrices(context))))) {
		return { response: publicApiError(
			"This route planner can check these drink limits only against recorded beer pint prices. Choose pints or remove the unsupported drink or serving limit.",
			"DRINK_PRICE_CONSTRAINTS_UNSUPPORTED",
			422,
		) };
	}
	const priceLimits = planPriceLimits(...priceInputs);
	applyStrictestRouteBudget(reconciled, priceLimits.routeBudgetPence);
	const area = getNightArea(context.nightArea);
	if (area.cityId !== cityId) {
		return { response: publicApiError(nightAreaCityMismatchMessage(area, cityId), "NIGHT_AREA_CITY_MISMATCH", 422) };
	}
	const routeReady = isNightAreaRouteReady(area, new Date(requestNow));
	const coverage = publicNightAreaCoverage(area);
	const plannedWindow = intake?.routeWindow ?? startWindow(planStartIso);
	const [whatsOnRows, weather] = await Promise.all([
		loadPlanGenerationBaselineWhatsOn(requestNow),
		loadPlanWeather(area, requestNow, plannedWindow),
	]);
	const temporalEvidence = planTemporalEvidence({
		...weather,
		nightSignalSnapshot,
		whatsOnRows,
		nightArea: area.slug,
		requestNow,
		routeWindow: intake?.routeWindow ?? (startsLaterNight(planStartIso, requestNow) ? plannedWindow : null),
	});
	const { weather: planningWeather, whatsOn: tonightRows, signalClaims: reviewedSignalClaims } = temporalEvidence;
	if (claimsForEntity(reviewedSignalClaims, "night_area", area.slug)
		.some((claim) => canAffectRoute(claim) && claim.routeEffect === "avoid")) {
		return { response: publicApiError(
			"Something's up in this area tonight, so we can't plan a night there. Pick another area.",
			"NIGHT_AREA_CONSTRAINT_BLOCKED",
			422,
			{ details: { nightArea: area.slug } },
		) };
	}
	const tonightByVenue = new Map<string, WhatsOnRow[]>();
	for (const row of tonightRows) {
		if (!row.venueId) continue;
		const current = tonightByVenue.get(row.venueId) ?? [];
		current.push(row);
		tonightByVenue.set(row.venueId, current);
	}
	const requestedCategory = planScoringDrinkCategory(context);
	const requestedCategories = [...new Set([
		...(planUsesPintPrices(context) ? ["beer" as const] : []),
		...NO_ALCOHOL_DRINK_CATEGORIES,
		...(requestedCategory ? [requestedCategory] : []),
	])];
	const categoryPriceRows = await readCommunityPriceCategoryIndex(
		requestedCategories,
		requestNow,
	);
	const priceRowsByVenue = Map.groupBy(categoryPriceRows.prices, (row) => row.venueId);
	const naLensPrices = trustedNoAlcoholLensPrices(priceRowsByVenue, requestNow);
	const drinkLensPrices = requestedCategory
		? trustedDrinkLensPrices(priceRowsByVenue, requestedCategory, requestNow)
		: undefined;
	const drinkPriceCoverageNote = requestedCategory
		? drinkLensCoverageNote(
			CATEGORY_META[requestedCategory].label.toLowerCase(),
			categoryPriceRows.degraded ? "degraded" : categoryPriceRows.truncated ? "partial" : "ready",
		)
		: null;
	const { focus, origin } = planCandidateGeography(context, area);
	const venues = (await loadConciergeVenues(cityId)).filter((venue) =>
		planGeographyContains(area, focus, venue) && !isNonPublicVenue(venue));
	const pintCap = priceLimits.pintCeiling;
	const pints = planUsesPintPrices(context);
	const named = pints ? await planBeerPrices(requirements, cityId, requestNow, selectedPlanBeer(context)) : null;
	if (named) {
		context.beerId = named.beer.id;
		reconciled.fieldSources.beerId = requirements.some((item) => item.kind === "drink") ? "query" : "context";
	} else {
		delete context.beerId;
		delete reconciled.fieldSources.beerId;
	}
	const pintEvidence = pints
		? named?.prices ?? await planPriceEvidenceForVenues(venues, requestNow, { cityId, rows: priceRowsByVenue })
		: null;
	// Every plan needs to know which pubs are Wetherspoon branches, so a route
	// takes one of them rather than three (`oneStopPerOperator`). Only a request
	// that asks for Spoons also earns the scoring boost.
	const wetherspoonBranchIds = await matchedWetherspoonsVenueIds(venues);
	const wetherspoonsMatchedIds = context.wetherspoonsPreferred ? wetherspoonBranchIds : undefined;
	const allowUnpricedBeer = named && allowUnpricedPlanBeer(cityId, pintCap, context.budgetLimitPence);
	const cappedVenues = !pintEvidence ? venues : venues.flatMap((venue): typeof venues => {
		const price = pintEvidence.get(venue.id);
		if (named && !price && !allowUnpricedBeer) return [];
		if (!fitsPintCeiling(price, pintCap)) return [];
		if (!price?.pence || !price.source) return [{ ...venue, cheapestPrice: null }];
		return [{ ...venue, cheapestPrice: price.pence / 100, priceSource: price.source.label,
			priceObservedAt: price.source.observedAt ?? undefined, measure: "pint" }];
	});
	const keptIds = parsedRequest.value.anchor?.venueIds?.map(canonicalBundledVenueId);
	const pricedCount = keptIds ? cappedVenues.filter((venue) => keptIds.includes(venue.id)).length : cappedVenues.length;
	const stopCount = normalizePlanStopCount(context.stopCount);
	let beerPriceGap: string | undefined;
	if (named && !allowUnpricedBeer && pricedCount < stopCount) {
		const scope = keptIds ? "on that route" : `in ${planAreaName(area.name, context.areaFocus)}`;
		const limit = pintCap === null ? "" : ` at ${formatGbp(pintCap)} or less`;
		const next = pintCap === null ? "Try another area or beer." : "Raise your limit or try another beer.";
		beerPriceGap = `We can’t confirm a pint of ${named.beer.label}${limit} at ${stopCount} pubs ${scope}. ${next}`;
	}
	const dietaryMenu = dietaryNeeds.length > 0
		? { need: dietaryNeeds[0]!, menuLinkVenueIds: await menuLinkVenueIds() }
		: null;
	// Keep rejected pubs only so the anchor check can explain the failed rule.
	const excludedCandidates: PlanGenerationCandidate[] = [];
	const candidates = cappedVenues
		.map((venue) => {
			const distance = distanceKm(origin, venue);
			const tonightEvents = tonightByVenue.get(venue.id) ?? [];
			const signalClaims = claimsForEntity(reviewedSignalClaims, "venue", venue.id);
			const scored = scoreVenueForPlan(
				venue,
				context,
				distance,
				tonightEvents,
				signalClaims,
				planningWeather,
				naLensPrices,
				wetherspoonsMatchedIds,
				drinkLensPrices,
				dietaryMenu?.menuLinkVenueIds,
			);
			return { venue, distance, tonightEvents, signalClaims, ...scored, selectedDrinkPrice: drinkLensPrices?.get(venue.id) ?? null,
				// An explicit unknown stops the route selector filling a named beer with the pub’s cheapest pint.
				pintPriceEvidence: pintEvidence?.get(venue.id)
					?? (named ? { pence: null, source: null, confidenceState: "unknown" as const } : null),
				operator: wetherspoonBranchIds.has(venue.id) ? "wetherspoon" : null };
		})
		.filter((candidate) => {
			const { venue, signalClaims } = candidate;
			if (venue.promoted === true
				|| signalClaims.some((claim) => canAffectRoute(claim) && claim.routeEffect === "avoid")) {
				excludedCandidates.push(candidate);
				return false;
			}
			return true;
		})
		.sort((a, b) => b.score - a.score);
	const dryRoundRoute = await dryRoundCandidates(query, candidates, context, area);
	if ("response" in dryRoundRoute) return dryRoundRoute;
	return { prepared: {
		requestNow,
		operationKey,
		query,
		intake,
		context,
		reconciled,
		cityId,
		area,
		routeReady,
		coverage,
		planningWeather,
		reviewedSignalClaims,
		naLensPrices,
		drinkPriceCoverageNote: named && allowUnpricedBeer ? `We don’t have ${named.beer.label} prices for this route.` : drinkPriceCoverageNote,
		dietaryMenu,
		dryRoundListed: dryRoundRoute.listed,
		beerPriceGap,
		candidates: dryRoundRoute.candidates,
		excludedCandidates,
		anchor: parsedRequest.value.anchor,
	} };
}

/**
 * A dry round (lib/dryRound.ts) is words on this one path, so its night is
 * alcohol-free whatever else the context says. Any other ask is left alone.
 */
function applyDryRoundNight(query: string, reconciled: ReturnType<typeof reconcilePlanContext>): void {
	if (!isDryRoundAsk(query) || reconciled.context.zeroProof) return;
	reconciled.context.zeroProof = true;
	reconciled.fieldSources.zeroProof = "query";
	reconciled.reasons = reconciled.reasons.filter(({ field }) => field !== "zeroProof");
	reconciled.reasons.push({ field: "zeroProof", evidence: "dry round", explanation: "A dry round is an alcohol-free night." });
}

/**
 * A dry round's stops: only the candidates that list an alcohol-free price,
 * read from the SAME listed lane the Alcohol-free chip on /near reads. Too few
 * is the answer, said with their names, and a read that failed is said as
 * such, never as an area with nothing listed. Any other ask keeps every
 * candidate and reads nothing.
 */
async function dryRoundCandidates(
	query: string,
	candidates: PlanGenerationCandidate[],
	context: NightContext,
	area: NightArea,
): Promise<{ response: Response } | { listed: ReadonlyMap<string, DryRoundAlcoholFree> | null; candidates: PlanGenerationCandidate[] }> {
	if (!isDryRoundAsk(query)) return { listed: null, candidates };
	const rows = await loadListedAlcoholFreeRows();
	if (!rows) {
		return { response: publicApiError(DRY_ROUND_UNREAD_LINE, "DRY_ROUND_PRICES_UNAVAILABLE", 503, { retryable: true }) };
	}
	const listed = dryRoundListedPrices(rows);
	const stopCount = normalizePlanStopCount(context.stopCount);
	const selection = dryRoundSelection(candidates, listed, stopCount);
	if (selection.ok) return { listed, candidates: selection.candidates };
	// A pub that lists no alcohol-free price is never brought in to pad it.
	return { response: publicApiError(
		dryRoundTooFewLine({ areaName: planAreaName(area.name, context.areaFocus), stopCount, listedNames: selection.listedNames }),
		"DRY_ROUND_TOO_FEW",
		422,
		{ details: { nightArea: area.slug, listedVenueCount: selection.listedNames.length, requestedStopCount: stopCount } },
	) };
}
