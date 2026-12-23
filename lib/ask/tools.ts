import { readPublicPricePresence } from "@/lib/publicPricePresence.server";
// Night OS Ask tool registry (ADR 0014). Server-only handlers with typed I/O
// and provenance. No tool invents a price.

import { DEFAULT_CITY_ID, parseCityId, type CityId } from "@/lib/cities";
import { otherCityToolResult } from "@/lib/ask/otherCityAsk";
import { READER_PLACE_UNKNOWN } from "@/lib/ask/readerPlace";
import { isIndependentAskTool, isVenueDiscoveryAsk, isVenueHoursQuestion, resolveAskJourney, resolveAskPriceIntent, routeAskDeterministically } from "@/lib/ask/router";
import { isGenericMapAsk, requestedVenueCount } from "@/lib/ask/routingPolicy";
import { communityCategoryEvidence, listedPintEvidence } from "@/lib/ask/toolContract";
import { formatGbp } from "@/lib/formatGbp";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { listedPriceReceipt } from "@/lib/listedPriceReceipt";
import { palCommunityPrices, palRecordedPint } from "@/lib/ask/palCommunityPrices.server";
import { readCommunityPricesWithStatus } from "@/lib/communityPriceStore";
import { palPlaceInQuery } from "@/lib/palPlaces";
import stationWalkData from "@/data/station_walk_access.json";
import { streetWalkMetres } from "@/lib/stationWalkAccess";
import { haversineKm } from "@/lib/haversine";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import { areaCircleForAsk } from "@/lib/concierge/areaCircle";
import { walkableDraftAround, walkableDraftRoute } from "@/lib/palPlanDraft";
import { straightLineWalkableKm } from "@/lib/planRouteOptimizer";
import { parseConciergeIntent } from "@/lib/concierge/intent";
import {
  QUIET_NOT_CHECKED,
  rankConciergeVenues,
  type ConciergeVenue,
} from "@/lib/concierge/rank";
import {
  outdoorSeatingInstead,
  requirementCoverageGaps,
  requirementKey,
  requirementProof,
  requirementProofLine,
  requirementProofs,
  requirementScarcityLine,
  unverifiedRequirements,
  venueRequirementsInText,
  type RequirementProof,
  type VenueRequirement,
} from "@/lib/concierge/requirements";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { withZoneEstimate } from "@/lib/zonePriceEstimate";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import {
  buildWhatsOnAnswer,
  detectWhatsOnIntent,
  filterRowsByArea,
  filterRowsByWeekday,
} from "@/lib/concierge/whatsOn";
import {
  CityMcpError,
  fetchCityStatus,
  fetchJourney,
  fetchThingsToDo,
  formatJourneyPoint,
} from "@/lib/citymcp/client";
import { fetchCityArea } from "@/lib/citymcp/area";
import { HERITAGE_UNAVAILABLE_LINE, retrieveHeritageWithStatus, type HeritageFact } from "@/lib/heritage";
import { isOurNote } from "@/lib/historicFilter";
import { citationSourceLabel } from "@/lib/citationSourceLabel";
import { loadWhatsOn } from "@/lib/whatsOnStore";
import { requirementContext } from "@/lib/ask/requirementContext.server";
import {
  isAskToolName,
  type AskCard,
  type AskProposal,
  type AskToolName,
} from "@/lib/ask/types";
import { CONCIERGE_TOOL_DEFINITIONS } from "@/lib/ask/conciergeTools";
import {
  toolCheapestPintNear,
  toolFindDesk,
  toolReportOccupancy,
  toolTonightNow,
  toolVenueDrinks,
} from "@/lib/ask/conciergeTools.server";
import { uniqueExactVenueNameMatch } from "@/lib/ask/venueResolution";
import { matchVenueByName } from "@/lib/ask/venueResolution.server";
import { searchVenueHours } from "@/lib/ask/venueHours.server";
import {
  HERITAGE_AMBIGUOUS_PUB_HINT,
  heritageQuestionVenueSubjects,
  heritageVenueNameMatches,
} from "@/lib/ask/heritageQuestion";
import { resolveCanonicalVenueId } from "@/lib/venueAliases";
import { isNonPublicVenue } from "@/lib/venueKindFilters";
import { STATIC_STATIONS } from "@/lib/staticStations";
import type {
  AskProvenance,
  AskToolArgs,
  AskToolContext,
  AskToolResult,
} from "@/lib/ask/toolContract";

export type {
  AskToolArgs,
  AskToolContext,
  AskToolResult,
} from "@/lib/ask/toolContract";

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function proposalId(prefix: string, seed: string): string {
  return `${prefix}:${seed}`.slice(0, 80);
}

function directoryProvenance(): AskProvenance {
  return { label: "On record", kind: "directory" };
}

// The card's one-line note: the lead reason, plus "Near <area>, N km" whenever
// the area circle alone made the pub eligible, so a widened pick says why.
function rankedNote(
  ranked: { reasons: string[]; nearAreaNote?: string },
  fallback = "",
): string {
  return [ranked.reasons[0] ?? fallback, ...ranked.reasons.filter((reason) => reason === QUIET_NOT_CHECKED), ranked.nearAreaNote]
    .filter((part, index, all): part is string => Boolean(part) && all.indexOf(part) === index)
    .join(" · ");
}

function venueCard(
  venue: ConciergeVenue,
  note: string,
  key?: string,
): AskCard {
  return {
    key: key ?? venue.id,
    venueId: venue.id,
    title: venue.name,
    place: venue.area,
    note,
    price: venue.cheapestPrice,
    provenance: venue.cheapestPrice !== null && venue.cheapestPrice > 0
      ? { kind: "directory", label: listedPriceReceipt(venue) }
      : directoryProvenance(),
  };
}

const PAL_DRAFT_STOP_MAX = 6;
const WALK_STATION_NAMES = new Set(stationWalkData.stations.map((station) => station.name.toLowerCase()));

function requirementNote(
  row: { venue: ConciergeVenue; reasons: readonly string[]; nearAreaNote?: string },
  requirements: readonly VenueRequirement[],
  evidence: readonly RequirementProof[],
  now: number,
): string {
  const proofs = requirements.flatMap((requirement, index) => {
    const proof = evidence[index];
    return proof ? [requirementProofLine(row.venue, requirement, proof, now)] : [];
  });
  const unchecked = row.reasons.filter((reason) => reason === QUIET_NOT_CHECKED);
  return [...proofs.slice(0, 2), ...unchecked, row.nearAreaNote].filter(Boolean).join(" · ");
}

const PLACE_RADIUS_KM = 1.5;

/** "near me" reads as an area called "me", so a reader's ask keeps no area. */
async function askIntent(query: string, ctx: AskToolContext): ReturnType<typeof parseConciergeIntent> {
  const parsed = await parseConciergeIntent(query, { skipModel: true });
  return ctx.readerPlace ? { ...parsed, intent: { ...parsed.intent, area: undefined } } : parsed;
}

/** The ask is about where the reader is, and they shared no position. */
function readerPlaceUnknown(tool: AskToolName): AskToolResult {
  return { ok: false, tool, data: null, provenance: [], cards: [], proposals: [], answerHint: READER_PLACE_UNKNOWN };
}

function withinPlace(place: { lat: number; lng: number }, venue: ConciergeVenue): boolean {
  return haversineKm([place.lng, place.lat], [venue.lng, venue.lat]) <= PLACE_RADIUS_KM;
}

/** What stands out among pubs ranked by distance, from the records alone. */
function nearestPicksLine(venues: readonly ConciergeVenue[], from: string): string {
  const [closest] = venues;
  if (!closest || venues.length < 2) return "";
  const priced = venues.flatMap((venue) => {
    const price = comparablePint(venue);
    return price === null ? [] : [{ venue, price }];
  });
  const lead = `${closest.name} is closest${from}`;
  if (priced.length < 2) return `${lead}.`;
  const cheapest = priced.reduce((best, row) => (row.price < best.price ? row : best));
  return cheapest.venue.id === closest.id
    ? `${lead} and the cheapest of these at ${formatGbp(cheapest.price)}.`
    : `${lead}. ${cheapest.venue.name} is the cheapest of these at ${formatGbp(cheapest.price)}.`;
}

async function toolSearchVenues(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  if (ctx.readerPlace && !ctx.readerPlace.point) return readerPlaceUnknown("search_venues");
  const query = str(args.query) || ctx.query;
  const limitRaw = requestedVenueCount(query) ?? (typeof args.limit === "number" ? args.limit : 4);
  const limit = Math.min(6, Math.max(1, Math.floor(limitRaw)));
  try {
    const parsed = await askIntent(query, ctx);
    const loadedVenues = await loadConciergeVenues(ctx.cityId);
    const otherCity = otherCityToolResult("search_venues", parsed.intent, ctx.cityId, query, loadedVenues, ctx.query);
    if (otherCity) return otherCity;
    const exclude = ctx.excludeVenueIds;
    const venues = loadedVenues.filter((venue) => !exclude?.has(venue.id));
    const ceiling = parsed.intent.maxPintPrice;
    const requiresPintPrice = resolveAskPriceIntent(query).kind === "pint";
    const requirements = venueRequirementsInText(query);
    const context = await requirementContext(requirements, ctx, query);
    const coverageGaps = requirementCoverageGaps(requirements, context);
    const reader = ctx.readerPlace?.point ?? null;
    // A model often rewrites the ask and drops the place, so the person's own words are read too.
    const place = reader ? { ...reader, name: "you", station: false }
      : ctx.cityId === "london" ? palPlaceInQuery(query) ?? (parsed.intent.area ? null : palPlaceInQuery(ctx.query)) : null;
    const scopedVenues = place ? venues.filter((venue) => !venue.promoted && withinPlace(place, venue)) : venues;
    const priceEligible = ceiling === undefined && !requiresPintPrice ? scopedVenues : scopedVenues.filter((venue) => {
      const price = comparablePint(venue);
      return price !== null && (ceiling === undefined || price <= ceiling);
    });
    const proven = priceEligible.flatMap((venue) => {
      const evidence = requirementProofs(venue, requirements, context);
      return evidence ? [{ venue, evidence }] : [];
    });
    const evidenceById = new Map(proven.map((row) => [row.venue.id, row.evidence]));
    const distanceCandidates = place ? proven.map((row) => {
      const directKm = haversineKm([place.lng, place.lat], [row.venue.lng, row.venue.lat]);
      const walk = place.station && WALK_STATION_NAMES.has(place.name.toLowerCase()) ? streetWalkMetres(row.venue, place) : null;
      return { ...row, directKm, walk };
    }) : [];
    const useWalk = distanceCandidates.length > 0 && distanceCandidates.every((row) => row.walk !== null);
    const rankingIntent = place ? { ...parsed.intent, area: undefined } : parsed.intent;
    const rankOptions = {
      limit,
      areaCircle: place ? undefined : areaCircleForAsk(ctx.cityId, parsed.intent.area),
      now: ctx.now,
    };
    const ranked = place
      ? distanceCandidates.sort((a, b) => (useWalk ? a.walk! - b.walk! : a.directKm - b.directKm) || a.venue.id.localeCompare(b.venue.id, "en-GB"))
        .slice(0, limit)
        .map((row) => ({ venue: row.venue, score: 0, reasons: parsed.intent.mood.includes("quiet") ? [QUIET_NOT_CHECKED] : [], evidence: row.evidence,
          nearAreaNote: reader ? `${walkMinutesFromKm(row.directKm)} min walk` : useWalk ? `Walk from ${place.name}: about ${Math.max(10, Math.round((row.walk ?? 0) / 10) * 10)} m` : `From ${place.name}: about ${Math.max(10, Math.round(row.directKm * 100) * 10)} m straight line` }))
      : rankConciergeVenues(proven.map((row) => row.venue), parsed.intent, rankOptions)
        .map((row) => ({ ...row, evidence: evidenceById.get(row.venue.id) ?? [] }));
    const taggedById = new Map(priceEligible.flatMap((venue) => {
      const tagged = evidenceById.has(venue.id) ? null : unverifiedRequirements(venue, requirements, context);
      return tagged ? [[venue.id, tagged] as const] : [];
    }));
    const unverified = rankConciergeVenues(priceEligible.filter((venue) => taggedById.has(venue.id)), rankingIntent, rankOptions)
      .map(({ venue }) => ({ id: venue.id, name: venue.name, requirements: taggedById.get(venue.id) ?? [] }));
    const seatingInstead = ranked.length < limit ? outdoorSeatingInstead(requirements) : null;
    const outdoorSeatingOnly = seatingInstead !== null && rankConciergeVenues(
      priceEligible.filter((venue) => requirementProof(venue, { kind: "garden" }, context) === null
        && requirementProofs(venue, seatingInstead, context) !== null),
      rankingIntent,
      { ...rankOptions, limit: 1 },
    ).length > 0;
    const cards = ranked.map((row) =>
      venueCard(
        row.venue,
        requirements.length
          ? requirementNote(row, requirements, row.evidence, context.now)
          : rankedNote(row),
        row.venue.id,
      ),
    );
    const proposals: AskProposal[] = cards
      .filter((c) => c.venueId)
      .slice(0, 3)
      .map((c) => ({
        id: proposalId("open", c.venueId),
        kind: "open_venue" as const,
        label: `Open ${c.title}`,
        venueId: c.venueId,
      }));
    return {
      ok: true,
      tool: "search_venues",
      data: {
        intent: parsed.intent,
        intentSource: parsed.source,
        requirements: requirements.map(requirementKey),
        coverageGaps,
        found: ranked.length,
        outdoorSeatingOnly,
        unverified,
        venues: ranked.map(({ venue, score, reasons, evidence }) => ({
          id: venue.id,
          name: venue.name,
          area: venue.area,
          lat: venue.lat,
          lng: venue.lng,
          cheapestPrice: venue.cheapestPrice,
          score,
          reasons,
          ...(evidence.length ? { evidence } : {}),
        })),
      },
      provenance: [directoryProvenance()],
      cards,
      proposals,
      answerHint:
        requirements.length && (cards.length < limit || coverageGaps.length)
          ? requirementScarcityLine({ requirements, found: cards.length, area: parsed.intent.area, coverageGaps, unverified: unverified.length, outdoorSeatingOnly })
          : cards.length > 0
            ? [
              cards.length < limit ? `Only ${cards.length} listed ${cards.length === 1 ? "pub matches" : "pubs match"} those choices.` : "",
              place ? nearestPicksLine(ranked.map((row) => row.venue), reader ? "" : ` to ${place.name}`) : "",
            ].filter(Boolean).join(" ")
            : reader ? "Nothing listed within a 20 minute walk of you matches that. Name an area or a station to look further."
            : "Nothing listed matches that. Try a nearby area or a broader mood.",
    };
  } catch {
    return {
      ok: false,
      tool: "search_venues",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: "I couldn't load listed venue options.",
      degraded: true,
    };
  }
}

async function toolWhatsOn(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const query = str(args.query) || ctx.query;
  const detected = detectWhatsOnIntent(query);
  if (!detected) {
    return {
      ok: false,
      tool: "whats_on",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint:
        "Ask about quiz nights, live music, sport or deals and I'll check the listings.",
    };
  }
  const unavailable = (): AskToolResult => ({
    ok: false,
    tool: "whats_on",
    data: null,
    provenance: [],
    cards: [],
    proposals: [],
    answerHint: "I couldn't load sourced listings just now.",
    degraded: true,
  });
  try {
    const { rows, asOf, readStatus } = await loadWhatsOn(
      {
        ...(detected.kind ? { kind: detected.kind } : {}),
        ...(detected.window === "tonight" ? { window: "tonight" as const } : {}),
      },
      {
        ...(ctx.now !== undefined ? { now: ctx.now } : {}),
        ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}),
      },
    );
    // A bundled read that could not run answers nothing. Refusing honestly is
    // the whole contract here; "no matches" would be an invented empty market.
    if (readStatus === "degraded") return unavailable();
    let matched = detected.area ? filterRowsByArea(rows, detected.area) : rows;
    if (detected.window === "weekday" && detected.weekday !== undefined) {
      matched = filterRowsByWeekday(matched, detected.weekday);
    }
    const answer = buildWhatsOnAnswer(detected, matched);
    const cards: AskCard[] = answer.listings.map((item, index) => ({
      key: item.id || `wo-${index}`,
      venueId: item.venueId ?? "",
      title: item.title,
      place: item.venue ?? "",
      note: item.detail ?? "",
      price: typeof item.priceGbp === "number" ? item.priceGbp : null,
      provenance: {
        label: item.source?.label || "What's On",
        ...(item.source?.url ? { url: item.source.url } : {}),
        kind: "whats-on",
      },
    }));
    const proposals: AskProposal[] = cards
      .filter((c) => c.venueId)
      .slice(0, 3)
      .map((c) => ({
        id: proposalId("open", c.venueId),
        kind: "open_venue" as const,
        label: `Open ${c.title}`,
        venueId: c.venueId,
      }));
    return {
      ok: true,
      tool: "whats_on",
      data: { ...answer, asOf },
      provenance: cards
        .map((c) => c.provenance)
        .filter((p): p is AskProvenance => Boolean(p)),
      cards,
      proposals,
      answerHint: answer.message,
    };
  } catch {
    return unavailable();
  }
}

async function toolVenueHeritage(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const venueName = str(args.venueName) || str(args.name);
  const venueId = str(args.venueId);
  const venues = await loadConciergeVenues(ctx.cityId);
  const subjects = heritageQuestionVenueSubjects(venues, ctx.query);
  const requested = subjects.flatMap((matches) => matches.length === 1 ? matches : []);
  const candidates = requested.filter((venue) =>
    (!venueId || venue.id === venueId) &&
    (!venueName || heritageVenueNameMatches([venue], venueName).length === 1),
  );
  const ambiguous = subjects.some((matches) => matches.length > 1);
  if (!candidates.length) {
    return {
      ok: false,
      tool: "venue_heritage",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: ambiguous
        ? HERITAGE_AMBIGUOUS_PUB_HINT
        : "Name a listed pub to ask about its story.",
    };
  }
  const records = await Promise.all(candidates.map(async ({ name, id }) => ({
    venueId: id,
    venueName: name,
    ...(await retrieveHeritageWithStatus({ venueId: id, venueName: name })),
  })));
  const sourceFor = (fact: HeritageFact): AskProvenance => ({
    label: isOurNote(fact) ? citationSourceLabel(fact) : fact.source.toUpperCase(),
    ...(fact.sourceRef ? { url: fact.sourceRef } : {}),
    kind: "heritage",
  });
  const provenance = records.flatMap(({ facts }) => facts.map(sourceFor));
  const missingStory = "I've got the basics but no fuller story on record yet. I won't make one up.";
  const cards: AskCard[] = records.map(({ venueId, venueName, facts, status }) => ({
    key: venueId,
    venueId,
    title: venueName,
    place: "",
    note: [facts.length
      ? facts
        .slice(0, 3)
        .map((f) => f.fact)
        .join(" ")
      : status === "ready" ? missingStory : "", status === "degraded" ? HERITAGE_UNAVAILABLE_LINE : ""].filter(Boolean).join(" "),
    price: null,
    provenance: facts[0] ? sourceFor(facts[0]) : { label: "Heritage", kind: "heritage" },
  }));
  const proposals: AskProposal[] = records.map(({ venueId, venueName }) => ({
    id: proposalId("open", venueId),
    kind: "open_venue",
    label: `Open ${venueName}`,
    venueId,
  }));
  return {
    ok: true,
    tool: "venue_heritage",
    degraded: records.some(({ status }) => status === "degraded"),
    data: records.length === 1 ? records[0] : { venues: records },
    provenance,
    cards,
    proposals,
    answerHint: [
      ...records.map(({ venueName, facts, status }) => [facts.length
        ? `On record for ${venueName}: ${facts.length} fact${facts.length === 1 ? "" : "s"}.`
        : status === "ready" ? missingStory : "", status === "degraded" ? HERITAGE_UNAVAILABLE_LINE : ""].filter(Boolean).join(" ")),
      ...(ambiguous ? [HERITAGE_AMBIGUOUS_PUB_HINT] : []),
    ].join(" "),
  };
}

async function toolVenuePrices(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const venueIdArg = str(args.venueId);
  const venueName = str(args.venueName) || str(args.name);
  const venues = await loadConciergeVenues(ctx.cityId);
  const venue =
    (venueIdArg ? venues.find((v) => v.id === venueIdArg) : null) ??
    (venueName ? await matchVenueByName(venues, venueName) : null) ??
    (await matchVenueByName(venues, ctx.query, { wholeQuestion: true }));

  if (!venue) {
    return {
      ok: false,
      tool: "venue_prices",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: "Name a listed pub to check a price.",
    };
  }

  const communityRead = await readCommunityPricesWithStatus(venue.id);
  const { bundle, recordedPrice, recordedVenue, unavailable: bundleUnavailable } = await palRecordedPint(venue);
  const intent = resolveAskPriceIntent(ctx.query);
  const trusted = await palCommunityPrices(communityRead.prices, recordedVenue, { pintOnly: intent.kind === "pint", cityId: ctx.cityId, now: ctx.now });
  const publicPresence = (await readPublicPricePresence([venue.id]))[venue.id] ?? "unknown";
  const pricesUnavailable = publicPresence === "unknown" || communityRead.degraded || bundleUnavailable;
  const pintDropPriceAbsent = publicPresence === "absent" && !pricesUnavailable;
  // Only complete public-price absence permits an estimate: the one the pin and sheet show.
  // It is never price evidence and never the card's price.
  const estimate = pintDropPriceAbsent
    ? withZoneEstimate(bundle, venue.zone, await loadZonePintIndex()).estimate ?? null
    : null;

  const curatedCard = venueCard(
    recordedVenue,
    recordedPrice !== null
      ? ""
      : estimate
        ? formatGbp(estimate.priceGbp)
        : pricesUnavailable
          ? "I couldn't read all recorded pint prices."
          : "No recorded pint price.",
    `${venue.id}:curated`,
  );
  const communityCards: AskCard[] = trusted.map((p, index) => ({
    key: `${venue.id}:c-${index}`,
    venueId: venue.id,
    title: venue.name,
    place: venue.area,
    note: p.drinkCategory,
    price: p.priceGbp,
    provenance: {
      label: "People-logged",
      kind: "community-price",
    },
  }));

  curatedCard.priceContext = true;
  // A logged pint is the price on the map, so the listed one does not stand beside it.
  const listedPrice = trusted.some((price) => price.drinkCategory === "beer") ? null : recordedPrice;
  const cards = listedPrice === recordedPrice ? [...communityCards, curatedCard] : communityCards;
  const provenance: AskProvenance[] = [
    directoryProvenance(),
    ...communityCards
      .map((c) => c.provenance)
      .filter((p): p is AskProvenance => Boolean(p)),
  ];
  const proposals: AskProposal[] = [
    {
      id: proposalId("open", venue.id),
      kind: "open_venue",
      label: `Open ${venue.name}`,
      venueId: venue.id,
    },
  ];

  const priceAnswer =
    trusted.length > 0
      ? `${venue.name}: ${[...trusted.map((price) => formatGbp(price.priceGbp)), ...(listedPrice !== null ? [formatGbp(listedPrice)] : [])].join(", ")}.`
      : recordedPrice !== null
        ? `${venue.name}: pint ${formatGbp(recordedPrice)}.`
        : estimate
          ? `${venue.name}: pint ${formatGbp(estimate.priceGbp)}.`
          : pricesUnavailable
            ? `${venue.name}: recorded pint prices are unavailable.`
            : `${venue.name}: no recorded pint price.`;
  const answerHint = `${communityRead.degraded ? "Some pint prices could not be read. " : ""}${priceAnswer}`;

  return {
    ok: true,
    tool: "venue_prices",
    data: {
      venueId: venue.id,
      curatedPrice: recordedPrice,
      estimate: estimate
        ? { estimateGbp: estimate.priceGbp, basis: estimate.basis, sampleSize: estimate.sampleSize }
        : null,
      communityDegraded: communityRead.degraded,
      trustedCommunity: trusted.map((p) => ({
        drinkCategory: p.drinkCategory,
        priceGbp: p.priceGbp,
        submittedAt: p.submittedAt,
        corroborations: p.corroborations,
      })),
    },
    provenance,
    cards,
    priceEvidence: [
      ...trusted.map((price, index) => communityCategoryEvidence(`${venue.id}:c-${index}`, venue.id, price)),
      ...(listedPrice !== null ? [listedPintEvidence(`${venue.id}:curated`, venue.id, listedPrice)] : []),
    ],
    proposals,
    answerHint,
    degraded: pricesUnavailable,
  };
}

async function toolCityStatus(
  _args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  try {
    const status = await fetchCityStatus(
      {},
      ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {},
    );
    const tubeBits = (status.tubeLines ?? [])
      .slice(0, 4)
      .map((line) => `${line.line}: ${line.status}`)
      .join("; ");
    const weather = status.weather
      ? `${status.weather.condition ?? "Weather"}${
          typeof status.weather.tempC === "number"
            ? ` ${status.weather.tempC}°C`
            : ""
        }`
      : "";
    const signalBits = status.signals
      .slice(0, 3)
      .map((s) => s.headline || s.detail || "")
      .filter(Boolean)
      .join("; ");
    const note = [weather, tubeBits, signalBits].filter(Boolean).join(" · ");
    const cards: AskCard[] = [
      {
        key: "city-status",
        venueId: "",
        title: "London right now",
        // No place line: the source rides the provenance chip, and "CityMCP"
        // here read as a place name a reader could go to.
        place: "",
        note: note || "No tube or weather notes right now.",
        price: null,
        provenance: { label: "CityMCP London", kind: "citymcp" },
      },
    ];
    return {
      ok: true,
      tool: "city_status",
      data: status,
      provenance: [{ label: "CityMCP London", kind: "citymcp" }],
      cards,
      proposals: [],
      answerHint: note
        ? `London right now: ${note}`
        : "London right now: no tube or weather notes.",
      degraded: status.stale === true,
    };
  } catch (error) {
    const message =
      error instanceof CityMcpError
        ? "City status is unavailable just now."
        : "City status is unavailable just now.";
    return {
      ok: false,
      tool: "city_status",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: message,
      degraded: true,
    };
  }
}

async function toolJourney(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const from = str(args.from);
  const to = str(args.to);
  const venues = await loadConciergeVenues(ctx.cityId);
  const fromVenue = uniqueExactVenueNameMatch(venues, from);
  const toVenue = uniqueExactVenueNameMatch(venues, to);

  if (!from) {
    return {
      ok: false,
      tool: "journey",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint:
        "Say where from and which listed pub to head to (or lat,lng points).",
    };
  }
  if (!to) {
    return {
      ok: false,
      tool: "journey",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: "Name a listed pub (or point) to journey to.",
    };
  }

  const stationName = from.toLowerCase().replace(/['’]/g, "");
  const fromStation = STATIC_STATIONS.find((station) =>
    station.name.toLowerCase().replace(/['’]/g, "") ===
      (stationName === "kings cross" ? "kings cross st pancras" : stationName),
  );
  const fromPoint = fromVenue
    ? formatJourneyPoint(fromVenue.lat, fromVenue.lng)
    : fromStation
      ? formatJourneyPoint(fromStation.lat, fromStation.lon)
      : from;
  const toPoint = toVenue
    ? formatJourneyPoint(toVenue.lat, toVenue.lng)
    : to;

  try {
    const result = await fetchJourney(
      { from: fromPoint, to: toPoint },
      ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {},
    );
    const cards: AskCard[] = result.journeys.slice(0, 3).map((j, index) => ({
      key: `journey-${index}`,
      venueId: toVenue?.id ?? "",
      title: `Journey ${index + 1}`,
      place: toVenue?.name ?? to,
      note: [
        `${j.durationMinutes} min`,
        j.arrivalTime ? `arrive ${j.arrivalTime}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
      price: null,
      provenance: { label: "CityMCP journey", kind: "citymcp" },
    }));
    const proposals: AskProposal[] = toVenue
      ? [
          {
            id: proposalId("open", toVenue.id),
            kind: "open_venue",
            label: `Open ${toVenue.name}`,
            venueId: toVenue.id,
          },
        ]
      : [];
    return {
      ok: true,
      tool: "journey",
      data: result,
      provenance: [{ label: "CityMCP journey", kind: "citymcp" }],
      cards,
      proposals,
      answerHint:
        cards.length > 0
          ? `Found ${cards.length} journey option${cards.length === 1 ? "" : "s"}.`
          : "No journey options came back for that pair.",
    };
  } catch {
    return {
      ok: false,
      tool: "journey",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: "I couldn't load a journey just now.",
      degraded: true,
    };
  }
}

async function toolAreaBuzz(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const area = str(args.area) || str(args.borough) || "Westminster";
  const provenance: AskProvenance[] = [
    { label: "CityMCP London", kind: "citymcp" },
  ];
  let degraded = false;
  let pintLine = "";
  let thingsLine = "";
  let areaData: unknown = null;
  let thingsData: unknown = null;

  try {
    const cityArea = await fetchCityArea(
      area,
      ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {},
    );
    areaData = cityArea;
    // The reader's sentence carries no service name: the source rides the
    // card's own provenance chip, never the prose.
    pintLine =
      cityArea.averagePintGbp != null
        ? `${cityArea.borough} average pint about ${formatGbp(cityArea.averagePintGbp)}.`
        : `No average pint figure for ${cityArea.borough} just now.`;
  } catch {
    degraded = true;
    pintLine = `Couldn't check the average pint for ${area} just now.`;
  }

  try {
    const things = await fetchThingsToDo({
      window: "tonight",
      area,
      limit: 4,
      ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}),
    });
    thingsData = things;
    const rows = things.opportunities ?? [];
    thingsLine =
      rows.length > 0
        ? `${rows.length} thing${rows.length === 1 ? "" : "s"} to do listed tonight.`
        : `Nothing listed to do round ${area} tonight.`;
    if (things.stale) degraded = true;
  } catch {
    degraded = true;
    thingsLine = "Things to do are unavailable just now.";
  }

  const cards: AskCard[] = [
    {
      key: `area-${area}`,
      venueId: "",
      title: area,
      place: "London",
      note: [pintLine, thingsLine].filter(Boolean).join(" "),
      price: null,
      priceContext: true,
      provenance: provenance[0],
    },
  ];

  return {
    ok: !degraded || Boolean(areaData || thingsData),
    tool: "area_buzz",
    data: { area, areaData, thingsData },
    provenance,
    cards,
    proposals: [],
    answerHint: cards[0]?.note || pintLine,
    degraded,
  };
}

async function toolProposePlan(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  if (ctx.readerPlace && !ctx.readerPlace.point) return readerPlaceUnknown("propose_plan");
  const reader = ctx.readerPlace?.point ?? null;
  const query = str(args.query) || ctx.query;
  try {
    const parsed = await askIntent(query, ctx);
    const loadedVenues = await loadConciergeVenues(ctx.cityId);
    const otherCity = otherCityToolResult("propose_plan", parsed.intent, ctx.cityId, query, loadedVenues, ctx.query);
    if (otherCity) return otherCity;
    const requirements = venueRequirementsInText(query);
    const context = await requirementContext(requirements, ctx, query);
    const coverageGaps = requirementCoverageGaps(requirements, context);
    const evidenceById = new Map<string, RequirementProof[]>();
    // A draft crawl may be sent to people who have never met, so it never
    // holds a members', students' or staff bar (lib/venueKindFilters.ts).
    const venues = loadedVenues
      .filter((venue) => !isNonPublicVenue(venue) && (!reader || withinPlace(reader, venue)))
      .filter((venue) => {
        const evidence = requirementProofs(venue, requirements, context);
        if (evidence) evidenceById.set(venue.id, evidence);
        return evidence !== null;
      });
    const stopCount = Math.min(PAL_DRAFT_STOP_MAX, Math.max(2, requestedVenueCount(query) ?? 3));
    const stopNote = (row: { venue: ConciergeVenue; reasons: string[]; nearAreaNote?: string }, fallback = "") => requirements.length
      ? requirementNote(row, requirements, evidenceById.get(row.venue.id) ?? [], context.now)
      : rankedNote(row, fallback);
    const requirementData = { requirements: requirements.map(requirementKey), coverageGaps };
    // Rank a wider pool than the three stops, then keep only a crawl that
    // walks under Plan's own rule (lib/palPlanDraft.ts), so "Open in Plan"
    // hands over pubs Plan can keep rather than three that merely rank well.
    const pool = rankConciergeVenues(venues, parsed.intent, {
      limit: 10,
      areaCircle: areaCircleForAsk(ctx.cityId, parsed.intent.area),
      now: ctx.now,
    });
    const asCandidate = (row: (typeof pool)[number]) =>
      ({ value: row, lat: row.venue.lat, lng: row.venue.lng, score: row.score });
    // An ask with no area ranks across London, so its best pubs rarely share
    // a street: then each ranked pub in turn gets its best companions from
    // the pubs one walking leg away.
    const ranked = walkableDraftRoute(pool.map(asCandidate), stopCount)
      ?? walkableDraftAround(pool.map(asCandidate), (seed) => rankConciergeVenues(
        venues.filter((venue) => venue.id !== seed.value.venue.id
          && straightLineWalkableKm([seed, venue]) !== null),
        parsed.intent,
        { limit: 10, now: ctx.now },
      ).map(asCandidate), stopCount);
    if (!ranked) {
      return {
        ok: false,
        tool: "propose_plan",
        data: { intent: parsed.intent, ...requirementData },
        provenance: [directoryProvenance()],
        cards: pool.slice(0, stopCount).map((row) =>
          venueCard(row.venue, stopNote(row), undefined),
        ),
        proposals: [],
        answerHint: requirements.length && (pool.length < stopCount || coverageGaps.length)
          ? requirementScarcityLine({ requirements, found: pool.length, area: parsed.intent.area, coverageGaps })
          : pool.length < stopCount
            ? `No ${stopCount}-stop route meets that ask with the information available.`
            : "These pubs are too far apart to walk as one crawl. Pick one to start, or name a smaller area.",
      };
    }
    const cards = ranked.map((row, index) =>
      venueCard(row.venue, `Stop ${index + 1}: ${stopNote(row, "Listed pick")}`, undefined),
    );
    const stopIds = cards.map((c) => c.venueId);
    const stopNames = cards.map((c) => c.title);
    const proposal: AskProposal = {
      id: proposalId("plan", stopIds.join("-")),
      kind: "draft_plan",
      label: "Open in Plan",
      query,
      stopIds,
      stopNames,
    };
    const openProposals: AskProposal[] = cards.map((c) => ({
      id: proposalId("open", c.venueId),
      kind: "open_venue" as const,
      label: `Open ${c.title}`,
      venueId: c.venueId,
    }));
    return {
      ok: true,
      tool: "propose_plan",
      data: {
        intent: parsed.intent,
        ...requirementData,
        stops: ranked.map(({ venue }) => ({
          id: venue.id,
          name: venue.name,
          area: venue.area,
          lat: venue.lat,
          lng: venue.lng,
          cheapestPrice: venue.cheapestPrice,
        })),
      },
      provenance: [{ label: "On record", kind: "plan" }],
      cards,
      proposals: [proposal, ...openProposals],
      answerHint: `Proposed draft: ${stopNames.join(" → ")}. Open in Plan to keep these pubs. Plan checks every stop, and nothing is saved until you do.`,
    };
  } catch {
    return {
      ok: false,
      tool: "propose_plan",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: "I couldn't draft a plan from the listed pubs.",
      degraded: true,
    };
  }
}

async function toolProposeMapAction(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const venueId = str(args.venueId);
  // The plain map names no pub. Neither its leftover words nor a name a model
  // attached may become one ("OK. Show me the map" once opened Me'An O'Brien's).
  if (!venueId && isGenericMapAsk(ctx.query)) {
    return {
      ok: true,
      tool: "propose_map_action",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: "Open the map to see every listed pub.",
    };
  }
  const venues = await loadConciergeVenues(ctx.cityId);
  const venue =
    (venueId ? venues.find((v) => v.id === venueId) : null) ??
    (await matchVenueByName(venues, str(args.venueName) || ctx.query));

  if (venue) {
    const proposals: AskProposal[] = [
      {
        id: proposalId("open", venue.id),
        kind: "open_venue",
        label: `Open ${venue.name}`,
        venueId: venue.id,
      },
      {
        id: proposalId("fly", venue.id),
        kind: "fly_to",
        label: `Fly to ${venue.name}`,
        lat: venue.lat,
        lng: venue.lng,
        place: venue.name,
        venueId: venue.id,
      },
    ];
    return {
      ok: true,
      tool: "propose_map_action",
      data: { venueId: venue.id, lat: venue.lat, lng: venue.lng },
      provenance: [directoryProvenance()],
      cards: [venueCard(venue, "Confirm to open or fly on the map.", undefined)],
      proposals,
      answerHint: `Ready to open ${venue.name} on the map when you confirm.`,
    };
  }

  const lat = num(args.lat);
  const lng = num(args.lng);
  if (lat != null && lng != null) {
    const place = str(args.place) || "That spot";
    return {
      ok: true,
      tool: "propose_map_action",
      data: { lat, lng, place },
      provenance: [],
      cards: [],
      proposals: [
        {
          id: proposalId("fly", `${lat},${lng}`),
          kind: "fly_to",
          label: `Fly to ${place}`,
          lat,
          lng,
          place,
        },
      ],
      answerHint: `Ready to fly the map to ${place} when you confirm.`,
    };
  }

  return {
    ok: false,
    tool: "propose_map_action",
    data: null,
    provenance: [],
    cards: [],
    proposals: [],
    answerHint: "Name a listed pub (or coordinates) to propose a map move.",
  };
}

const HANDLERS: Record<
  AskToolName,
  (args: AskToolArgs, ctx: AskToolContext) => Promise<AskToolResult>
> = {
  search_venues: toolSearchVenues,
  whats_on: toolWhatsOn,
  venue_heritage: toolVenueHeritage,
  venue_prices: toolVenuePrices,
  city_status: toolCityStatus,
  journey: toolJourney,
  area_buzz: toolAreaBuzz,
  propose_plan: toolProposePlan,
  propose_map_action: toolProposeMapAction,
  // Pub Pal V0.1 concierge wave (R-015). Handlers live beside their policy in
  // lib/ask/conciergeTools*, the same delegation shape as socialCrewActor.
  cheapest_pint_near: toolCheapestPintNear,
  tonight_now: toolTonightNow,
  venue_drinks: toolVenueDrinks,
  find_desk: toolFindDesk,
  report_occupancy: toolReportOccupancy,
};

/** Tool schema for the allowlisted Night OS tools. */
export function askToolDefinitions(): Array<{
  type: "function";
  function: {
    name: AskToolName;
    description: string;
    parameters: Record<string, unknown>;
  };
}> {
  return [
    {
      type: "function",
      function: {
        name: "search_venues",
        description:
          "Rank listed pubs by mood, area, group size, and budget. Never invents venues.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string" },
            limit: { type: "number" },
          },
        },
      },
    },
    {
      type: "function",
      function: {
        name: "whats_on",
        description:
          "Look up sourced What's On listings (quiz, sport, deals) for tonight or a weekday.",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
        },
      },
    },
    {
      type: "function",
      function: {
        name: "venue_heritage",
        description:
          "Retrieve on-record heritage facts for a named listed pub. Never invents history.",
        parameters: {
          type: "object",
          properties: {
            venueName: { type: "string" },
            venueId: { type: "string" },
          },
        },
      },
    },
    {
      type: "function",
      function: {
        name: "venue_prices",
        description:
          "Read listed and corroborated people-logged prices for a pub. Never invents figures.",
        parameters: {
          type: "object",
          properties: {
            venueName: { type: "string" },
            venueId: { type: "string" },
          },
        },
      },
    },
    {
      type: "function",
      function: {
        name: "city_status",
        description: "London live weather, tube, and city signals via CityMCP.",
        parameters: { type: "object", properties: {} },
      },
    },
    {
      type: "function",
      function: {
        name: "journey",
        description: "Transit journey between two points or listed pubs via CityMCP.",
        parameters: {
          type: "object",
          properties: {
            from: { type: "string" },
            to: { type: "string" },
          },
          required: ["from", "to"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "area_buzz",
        description: "Borough pint average and things to do tonight via CityMCP.",
        parameters: {
          type: "object",
          properties: {
            area: { type: "string" },
            borough: { type: "string" },
          },
        },
      },
    },
    {
      type: "function",
      function: {
        name: "propose_plan",
        description:
          "Propose a three-stop draft from listed pubs. Saves nothing: the user opens Plan with the ask through one link, and nothing is stored until they lock a route there.",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
        },
      },
    },
    {
      type: "function",
      function: {
        name: "propose_map_action",
        description:
          "Propose opening a pub sheet or flying the map. User must confirm before anything moves.",
        parameters: {
          type: "object",
          properties: {
            venueId: { type: "string" },
            venueName: { type: "string" },
            lat: { type: "number" },
            lng: { type: "number" },
            place: { type: "string" },
          },
        },
      },
    },
    ...CONCIERGE_TOOL_DEFINITIONS,
  ];
}

export async function runAskTool(
  name: string,
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  if (!isAskToolName(name)) {
    return {
      ok: false,
      tool: "search_venues",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: "That tool is not available.",
    };
  }
  const intent = resolveAskPriceIntent(ctx.query);
  if (intent.kind === "unsupported" && !isIndependentAskTool(name)) {
    return {
      ok: false, tool: name, data: { kind: "unsupported-price", code: intent.coverage.code },
      provenance: [], cards: [], proposals: [], priceEvidence: [], answerHint: intent.coverage.answer,
    };
  }
  if (isVenueHoursQuestion(ctx.query) && !isIndependentAskTool(name)) {
    return searchVenueHours(ctx.query, ctx);
  }
  let toolName = name;
  let toolArgs = ctx.query.trim() ? { ...args, query: ctx.query } : args;
  if (name === "journey") {
    const journey = resolveAskJourney(ctx.query);
    if (journey) toolArgs = { ...toolArgs, from: str(args.from) || "London Bridge", ...journey };
  }
  if (intent.kind === "menu" && !isIndependentAskTool(name)) {
    toolName = "venue_drinks";
    toolArgs = { venueName: intent.venueName };
  }
  const answersPrice = ["search_venues", "venue_prices", "venue_drinks", "cheapest_pint_near"].includes(name);
  const discoveryCall = isVenueDiscoveryAsk(ctx.query) && (answersPrice || name === "venue_heritage")
    ? routeAskDeterministically(ctx.query).find((call) => call.name === "search_venues") : undefined;
  if (discoveryCall) {
    toolName = discoveryCall.name;
    toolArgs = discoveryCall.args;
  } else if (answersPrice && intent.kind === "recorded-drinks") {
    toolName = "venue_drinks";
    toolArgs = { venueName: intent.venueName, ...(intent.category ? { drinkCategory: intent.category } : {}) };
  } else if (answersPrice && intent.kind === "drink-venues") {
    toolName = "search_venues";
    toolArgs = { query: ctx.query, limit: 4 };
  } else if (answersPrice && (intent.kind === "pint" || intent.kind === "pub-price")) {
    const priceCall = routeAskDeterministically(ctx.query)
      .find((call) => call.name === "venue_prices" || call.name === "cheapest_pint_near");
    if (priceCall) {
      toolName = priceCall.name;
      toolArgs = { ...priceCall.args, ...(intent.venueName ? { venueName: intent.venueName } : {}) };
    }
    if (intent.kind === "pint" && intent.foodAvailability) toolArgs = { ...toolArgs, foodOnly: true };
  }
  const venueId = str(toolArgs.venueId);
  const canonicalArgs = venueId
    ? { ...toolArgs, venueId: await resolveCanonicalVenueId(venueId) }
    : toolArgs;
  const result = await HANDLERS[toolName](canonicalArgs, ctx);
  if (!result.priceEvidence && ["search_venues", "propose_plan", "propose_map_action"].includes(result.tool)) {
    return {
      ...result,
      priceEvidence: result.cards.flatMap((card) => typeof card.price === "number" && card.venueId
        ? [listedPintEvidence(card.key, card.venueId, card.price)] : []),
    };
  }
  return result;
}

export function resolveAskCityId(raw: unknown): CityId {
  if (typeof raw === "string") {
    const parsed = parseCityId(raw);
    if (parsed) return parsed;
  }
  return DEFAULT_CITY_ID;
}
