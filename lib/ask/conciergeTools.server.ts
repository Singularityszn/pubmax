import "server-only";

// Server handlers for the five Pub Pal V0.1 concierge tools (ADR 0014, R-015).
//
// Every handler is a thin call into a lane that already exists - the listed
// venue index, the near-me ranking, the community price store, the What's-On
// spine - plus the pure policy in `lib/ask/conciergeTools.ts`. Nothing here
// derives a price, widens a trust gate, or writes anything.

import { uniqueExactVenueNameMatch } from "@/lib/ask/venueResolution";
import { nightAreaForMapQuery, nightAreaOverBorough } from "@/lib/nightAreas";
import { venueSearchNames } from "@/lib/venueSearchNames.mjs";
import {
  CHEAPEST_NEAR_NO_ANCHOR,
  CROWD_READING_NOT_LIVE,
  cheapestNearEmptyLine,
  cheapestNearHeadline,
  cheapestNearRowNote,
  findDeskEmptyLine,
  findDeskRowNote,
  isDeicticPlaceWord,
  isPlaceShapedWord,
  OCCUPANCY_LEVEL_LABELS,
  occupancyReportOutcome,
  occupancyStoreState,
  splitTonightRowsByNow,
  tonightNowLine,
  VENUE_DRINKS_NO_VENUE,
  venueDrinksAnswerLine,
  type CheapestNearAnchor,
  type FindDeskEmptyReason,
} from "@/lib/ask/conciergeTools";
import { READER_PLACE_UNKNOWN } from "@/lib/ask/readerPlace";
import { loadDeskVenues } from "@/lib/ask/deskVenues.server";
import { toolFindLondonDesk } from "@/lib/ask/londonDeskSearch.server";
import { formatGbp } from "@/lib/formatGbp";
import type {
  AskToolArgs,
  AskToolContext,
  AskToolResult,
} from "@/lib/ask/toolContract";
import { palCommunityPrices, palRecordedPint } from "@/lib/ask/palCommunityPrices.server";
import { communityCategoryEvidence, listedPintEvidence } from "@/lib/ask/toolContract";
import { askCardSources, type AskCard, type AskProposal, type AskSource } from "@/lib/ask/types";
import {
  drivesMap,
  type CommunityPrice,
} from "@/lib/communityPrice";
import { readCommunityPricesWithStatus } from "@/lib/communityPriceStore";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import { listedVenuePintEvidence } from "@/lib/comparableVenuePint";
import { DRINK_MEASURE_LABEL, statedDrinkMeasure } from "@/lib/drinkMeasure";
import { listedPriceReceipt } from "@/lib/listedPriceReceipt";
import { DEFAULT_DRINK_LANE, orderVenueDrinkPrices } from "@/lib/drinkLanes";
import { categoryLabel, isDrinkCategory, type DrinkCategory } from "@/lib/drinks";
import {
  rankBoroughCheapest,
  rankCityCheapest,
  rankNearMe,
  type NearMeCard,
  type PricedPoint,
} from "@/lib/nearMeAnswer";
import { whatsOnBarePriceGbp } from "@/lib/whatsOn";
import { loadWhatsOn } from "@/lib/whatsOnStore";
import { filterRowsByArea } from "@/lib/concierge/whatsOn";
import { publishedMenuCards, publishedMenuAnswer } from "@/lib/ask/publishedMenu.server";
import { resolveAskPriceIntent } from "@/lib/ask/router";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { getPricedVenues } from "@/lib/venuePriceIndex";
const DIRECTORY: AskSource = { label: "On record", kind: "directory" };
const PEOPLE_LOGGED: AskSource = {
  label: "People-logged",
  kind: "community-price",
};

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function limitOf(value: unknown, fallback: number, cap: number): number {
  const raw = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(cap, Math.max(1, Math.floor(raw)));
}

/**
 * A named pub.
 *
 * `"strict"` drops the substring pass, and it is what a ROUTED name gets: a
 * word the drinker offered as a place, matched loosely, lands on any pub
 * holding those letters, which is how "Camden" once answered "Camden Head".
 */
function withoutLeadingArticle(value: string): string {
  return value.trim().toLowerCase().replace(/^the\s+/, "");
}

function matchVenue(
  venues: readonly ConciergeVenue[],
  needle: string,
  mode: "loose" | "strict" = "loose",
): ConciergeVenue | null {
  const text = needle.trim().toLowerCase();
  if (!text) return null;
  const bare = withoutLeadingArticle(text);
  // An EXACT name, article or not, is the pub they named: the router strips
  // "the" before this, so "The Angel" arrives as "Angel" and must still find
  // The Angel.
  const exact = uniqueExactVenueNameMatch(venues, needle)
    ?? uniqueExactVenueNameMatch(venues, `The ${bare}`);
  if (exact) return exact;
  // Past an exact name, a place-shaped word may never land on a name-alike pub:
  // "Angel" is Islington, not The Angel Hillingdon on a prefix.
  if (isPlaceShapedWord(needle)) return null;
  return (
    venues.find((v) => venueSearchNames(v).some((name) => withoutLeadingArticle(name).startsWith(bare))) ??
    (mode === "loose"
      ? (venues.find((v) => venueSearchNames(v).some((name) => name.toLowerCase().includes(text))) ?? null)
      : null)
  );
}

function matchArea(
  venues: readonly { area: string }[],
  needle: string,
): string | null {
  const text = needle.trim().toLowerCase();
  if (!text) return null;
  const hit = venues.find((v) => v.area.trim().toLowerCase() === text);
  return hit ? hit.area : null;
}

function toPricedPoints(venues: readonly ConciergeVenue[]): PricedPoint[] {
  return venues.map((venue) => ({
    id: venue.id,
    name: venue.name,
    lat: venue.lat,
    lng: venue.lng,
    cheapestPrice: venue.cheapestPrice,
    priceSource: venue.priceSource,
    priceObservedAt: venue.priceObservedAt,
    anchorLabel: venue.anchorLabel,
    cheapestPint: venue.cheapestPint,
    measure: venue.measure,
    borough: venue.area,
  }));
}

function openProposal(venueId: string, name: string): AskProposal {
  return {
    id: `open:${venueId}`.slice(0, 80),
    kind: "open_venue",
    label: `Open ${name}`,
    venueId,
  };
}

// ---------------------------------------------------------------------------

export async function toolCheapestPintNear(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const venues = await loadConciergeVenues(ctx.cityId);
  if (venues.length === 0) {
    return {
      ok: false,
      tool: "cheapest_pint_near",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: cheapestNearEmptyLine(
        { kind: "area", area: "London" },
        "unavailable",
      ),
      degraded: true,
    };
  }

  const readerPlace = ctx.readerPlace;
  if (readerPlace && !readerPlace.point) {
    return {
      ok: false, tool: "cheapest_pint_near", data: null, provenance: [], cards: [], proposals: [],
      answerHint: READER_PLACE_UNKNOWN,
    };
  }

  const venueId = str(args.venueId);
  // "near me" is not a place. A word that only names the reader's own position
  // is refused here, because this tool answers from a pub or an area alone.
  const areaArg = isDeicticPlaceWord(args.area) ? "" : str(args.area);
  const venueNameArg = isDeicticPlaceWord(args.venueName)
    ? ""
    : str(args.venueName);
  // An AREA word is answered as an area or not at all. The pack files a pub
  // under its borough, so a district it cannot place ("Angel") has no area to
  // rank and must never become the pub of that name on the other side of the
  // city. A named CENTRE still resolves to its pub, and a centre that names a
  // borough is read as that borough.
  const isLondonArea = areaArg.toLowerCase() === "london";
  // District words stay refused here. Only known boroughs scope cheapest pints,
  // and a name that means its night area ("Camden") is not read as the borough.
  const boroughOf = (word: string) => word && !nightAreaOverBorough(ctx.cityId, word) ? matchArea(venues, word) : null;
  const areaFromArea = boroughOf(areaArg);
  const areaFromVenueName = !areaFromArea ? boroughOf(venueNameArg) : null;
  const area = isLondonArea
    ? "London"
    : areaFromArea ?? areaFromVenueName;
  let anchorVenue: ConciergeVenue | null =
    (venueId ? venues.find((v) => v.id === venueId) : null) ??
    (areaFromVenueName ? null : matchVenue(venues, venueNameArg));

  let anchor: CheapestNearAnchor | null = null;
  if (readerPlace) {
    anchor = { kind: "reader" };
    anchorVenue = null;
  } else if (anchorVenue) {
    anchor = {
      kind: "venue",
      venueId: anchorVenue.id,
      name: anchorVenue.name,
      area: anchorVenue.area,
    };
  } else if (area) {
    anchor = { kind: "area", area };
  } else {
    const placeNeedle = areaArg || venueNameArg;
    const nightArea = placeNeedle ? nightAreaForMapQuery(ctx.cityId, placeNeedle) : null;
    if (nightArea) {
      anchor = { kind: "area", area: placeNeedle };
      anchorVenue = {
        id: `night-area:${nightArea.slug}`,
        name: nightArea.name,
        lat: nightArea.centre.lat,
        lng: nightArea.centre.lng,
        area: nightArea.name,
        cheapestPrice: 0,
        searchText: "",
      } as ConciergeVenue;
    }
  }

  if (!anchor) {
    return {
      ok: false,
      tool: "cheapest_pint_near",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: CHEAPEST_NEAR_NO_ANCHOR,
    };
  }

  const limit = limitOf(args.limit, 4, 5);
  // "Somewhere new" leaves the owner's visits out of the answers, never out of the anchor match.
  const candidates = ctx.excludeVenueIds ? venues.filter((venue) => !ctx.excludeVenueIds!.has(venue.id)) : venues;
  const points = toPricedPoints(args.foodOnly === true ? candidates.filter((venue) => venue.amenities.food) : candidates);
  let rows: NearMeCard[];
  let scope: "walkable" | "widened" | "none";
  if (readerPlace?.point) {
    const answer = rankNearMe(readerPlace.point.lat, readerPlace.point.lng, points, { maxAnswers: limit });
    rows = answer.cards.slice(0, limit);
    scope = answer.scope;
  } else if (anchorVenue && (anchor.kind === "venue" || anchorVenue.id.startsWith("night-area:"))) {
    const answer = rankNearMe(anchorVenue.lat, anchorVenue.lng, points, {
      maxAnswers: limit + 1,
    });
    // The anchor itself is not an answer to "cheapest pint NEAR it".
    rows = answer.cards.filter((card) => card.id !== anchorVenue.id).slice(0, limit);
    scope = answer.scope;
  } else {
    rows =
      anchor.kind !== "area" || anchor.area.toLowerCase() === "london"
        ? rankCityCheapest(points, limit)
        : rankBoroughCheapest(points, anchor.area, limit);
    scope = rows.length > 0 ? "walkable" : "none";
  }

  const [cheapest] = rows;
  if (!cheapest) {
    return {
      ok: true,
      tool: "cheapest_pint_near",
      data: { anchor, rows: [] },
      provenance: [DIRECTORY],
      cards: [],
      proposals: [],
      answerHint: cheapestNearEmptyLine(anchor, "ready"),
    };
  }

  const pricedVenues = ctx.cityId === "london" ? await getPricedVenues().catch(() => []) : [];
  const listedById = new Map(venues.map((venue) => [venue.id, venue]));
  const recordById = new Map(pricedVenues.map((venue) => [venue.id, venue]));
  const cards: AskCard[] = rows.map((row) => {
    const venue = listedById.get(row.id);
    const evidence = venue?.cheapestPrice === row.cheapestPrice
      ? listedVenuePintEvidence(venue, recordById.get(row.id), ctx.now)
      : {};
    const measure = statedDrinkMeasure(evidence.measure);
    return {
      key: `cheapest:${row.id}`,
      venueId: row.id,
      title: row.name,
      place: row.borough,
      note: [
        cheapestNearRowNote({ walkMinutes: row.walkMinutes ?? null }),
        evidence.cheapestPint?.trim() ? formatDrinkTagName(evidence.cheapestPint.trim()) : "Drink not recorded",
        measure ? DRINK_MEASURE_LABEL[measure] : null,
      ].filter(Boolean).join(" · "),
      price: row.cheapestPrice,
      provenance: {
        kind: "directory",
        label: `${listedPriceReceipt(evidence)}${evidence.priceSource?.trim() ? " Link unavailable." : ""}`,
      },
    };
  });

  return {
    ok: true,
    tool: "cheapest_pint_near",
    data: { anchor, scope, rows, venues: rows.flatMap((row) => {
      const venue = venues.find((item) => item.id === row.id);
      return venue ? [{ id: venue.id, lat: venue.lat, lng: venue.lng }] : [];
    }) },
    provenance: askCardSources(cards),
    cards,
    priceEvidence: rows.map((row) => listedPintEvidence(`cheapest:${row.id}`, row.id, row.cheapestPrice)),
    proposals: cards
      .slice(0, 3)
      .map((card) => openProposal(card.venueId, card.title)),
    answerHint: `${cheapestNearHeadline(anchor, scope)}: ${cheapest.name} at ${formatGbp(cheapest.cheapestPrice)}.`,
  };
}

// ---------------------------------------------------------------------------

export async function toolTonightNow(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const area = str(args.area) || null;
  const now = ctx.now ?? Date.now();
  const unavailable = (): AskToolResult => ({
    ok: false,
    tool: "tonight_now",
    data: null,
    provenance: [],
    cards: [],
    proposals: [],
    answerHint: tonightNowLine({ area, onNow: 0, later: 0, read: "unavailable" }),
    degraded: true,
  });
  try {
    const { rows, kindObservedAt, readStatus } = await loadWhatsOn(
      { window: "tonight" },
      { now, ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}) },
    );
    // A bundled read that could not run is not a city with nothing on. Saying
    // "Nothing sourced for tonight" here would be the exact claim the honesty
    // law forbids, so it takes the same way out a thrown read takes.
    if (readStatus === "degraded") return unavailable();
    const scoped = area ? filterRowsByArea(rows, area) : rows;
    const split = splitTonightRowsByNow(scoped, now);
    const cards: AskCard[] = [...split.onNow, ...split.later, ...split.dateOnly]
      .slice(0, 6)
      .map((row, index) => ({
        key: row.id || `now-${index}`,
        venueId: row.venueId ?? "",
        title: row.title,
        place: row.placeName,
        // A date-only listing gets its own source-stated line. Saying "still to
        // start" would be a claim about a start time the source withheld.
        note: split.dateOnly.includes(row)
          ? (row.timeEvidence ?? "")
          : split.onNow.includes(row)
            ? "On right now"
            : "Still to start tonight",
        price: whatsOnBarePriceGbp(row),
        provenance: {
          label: row.source?.label || "What's On",
          ...(row.source?.url ? { url: row.source.url } : {}),
          kind: "whats-on" as const,
        },
      }));
    const line = tonightNowLine({
      area,
      onNow: split.onNow.length,
      later: split.later.length,
      dateOnly: split.dateOnly.length,
      read: "ready",
    });
    return {
      ok: true,
      tool: "tonight_now",
      data: {
        area,
        onNow: split.onNow.length,
        later: split.later.length,
        dateOnly: split.dateOnly.length,
        kindObservedAt,
      },
      provenance: cards
        .map((card) => card.provenance)
        .filter((source): source is AskSource => Boolean(source)),
      cards,
      proposals: cards
        .filter((card) => card.venueId)
        .slice(0, 3)
        .map((card) => openProposal(card.venueId, card.title)),
      answerHint: `${line} ${CROWD_READING_NOT_LIVE}`,
    };
  } catch {
    return unavailable();
  }
}

// ---------------------------------------------------------------------------

function resolveVenueDrinksTarget(
  venues: readonly ConciergeVenue[],
  args: AskToolArgs,
  query: string,
) {
  const venueId = str(args.venueId);
  // This tool reads ONE pub. A routed name is matched on an exact or prefix
  // name only, and a word that names a borough is refused outright, because a
  // substring pass turns "Camden" into "Camden Head" and answers about a pub
  // the drinker never asked about.
  const venueNameArg = str(args.venueName);
  const namesArea = venueNameArg
    ? matchArea(venues, venueNameArg) !== null
    : false;
  const menuNameParts = venueNameArg.split(/,\s*|\s+in\s+/i);
  const menuName = menuNameParts[0] ?? "";
  const menuArea = menuNameParts.slice(1).join(", ").trim();
  const menuVenues = menuArea
    ? venues.filter((candidate) => candidate.area.toLowerCase() === menuArea.toLowerCase())
    : venues;
  const namedMenuVenue = uniqueExactVenueNameMatch(venues, venueNameArg)
    ?? uniqueExactVenueNameMatch(menuVenues, menuName)
    ?? uniqueExactVenueNameMatch(menuVenues, `The ${withoutLeadingArticle(menuName)}`)
    ?? uniqueExactVenueNameMatch(menuVenues.filter((candidate) => candidate.canonical), menuName)
    ?? uniqueExactVenueNameMatch(menuVenues.filter((candidate) => candidate.canonical), `The ${withoutLeadingArticle(menuName)}`);
  const isMenuRequest = resolveAskPriceIntent(query).kind === "menu";
  const venue =
    (venueId ? venues.find((v) => v.id === venueId) : null) ??
    (namesArea ? null : isMenuRequest || menuArea ? namedMenuVenue : matchVenue(venues, venueNameArg, "strict")) ??
    (venueNameArg ? null : matchVenue(venues, query, "strict"));

  return { venue, venueId, namedMenuVenue, isMenuRequest };
}

function venueDrinkAnswerHint({
  venue,
  drinkCategory,
  readDegraded,
  figures,
  pintGbp,
  menuReadAllowed,
  menu,
}: {
  venue: ConciergeVenue;
  drinkCategory: DrinkCategory | null;
  readDegraded: boolean;
  /** The logged and listed drinks. The menu's own rows count beside them. */
  figures: number;
  pintGbp: number | null;
  menuReadAllowed: boolean;
  menu: Awaited<ReturnType<typeof publishedMenuCards>>;
}): string {
  const readUnavailable = readDegraded || menu.unavailable || !menuReadAllowed;
  const status = readUnavailable ? "unavailable" : "ready";
  const priceCount = figures + menu.cards.length;
  const categoryName = drinkCategory ? categoryLabel(drinkCategory).toLocaleLowerCase("en-GB") : null;
  return categoryName
    ? [
        readUnavailable ? `Some ${categoryName} prices could not be read at ${venue.name}.` : null,
        priceCount > 0
          ? `${venue.name}: ${priceCount} ${categoryName} ${priceCount === 1 ? "price" : "prices"}.`
          : readUnavailable ? null : `No ${categoryName} prices recorded at ${venue.name} yet.`,
        pintGbp !== null ? `Pint: ${formatGbp(pintGbp)}.` : null,
        !menuReadAllowed ? "Name the pub's area to read its menu prices." : menu.cards.length ? publishedMenuAnswer(menu.cards) : menu.unavailable
          ? "Menu item prices could not be read." : "No matching menu item prices.",
      ].filter(Boolean).join(" ")
    : [venueDrinksAnswerLine({ venueName: venue.name, figures: priceCount, read: status }), publishedMenuAnswer(menu.cards)].filter(Boolean).join(" ");
}

async function venuePintAnswer(venue: ConciergeVenue, prices: readonly CommunityPrice[], ctx: AskToolContext) {
  const { recordedVenue } = await palRecordedPint(venue);
  const [pint = null] = await palCommunityPrices(prices, recordedVenue, { pintOnly: true, cityId: ctx.cityId, now: ctx.now });
  return { recordedVenue, pint };
}

export async function toolVenueDrinks(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const requestedCategory = args.drinkCategory;
  if (requestedCategory !== undefined && !isDrinkCategory(requestedCategory)) {
    return {
      ok: false,
      tool: "venue_drinks",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: "That drink category is not supported. Ask for a pub's recorded drinks.",
    };
  }
  const drinkCategory = requestedCategory ?? null;
  const venues = await loadConciergeVenues(ctx.cityId);
  const { venue, venueId, namedMenuVenue, isMenuRequest } = resolveVenueDrinksTarget(venues, args, ctx.query);

  if (!venue) {
    return {
      ok: false,
      tool: "venue_drinks",
      data: null,
      provenance: [],
      cards: [],
      proposals: [],
      answerHint: VENUE_DRINKS_NO_VENUE,
    };
  }

  const menuReadAllowed = Boolean(isMenuRequest || venueId || namedMenuVenue?.id === venue.id);
  const menu = menuReadAllowed
    ? await publishedMenuCards(venue.id, ctx.query, drinkCategory ?? undefined)
    : { cards: [], unavailable: false };
  if (isMenuRequest) {
    return {
      ok: !menu.unavailable, tool: "venue_drinks", data: { venueId: venue.id, menu: menu.cards.map((card) => card.menuEvidence) },
      cards: menu.cards, provenance: askCardSources(menu.cards),
      priceEvidence: menu.cards.flatMap((card) => card.menuEvidence && card.price !== null
        ? [{ ...card.menuEvidence, cardKey: card.key, venueId: card.venueId, priceGbp: card.price }] : []),
      proposals: [openProposal(venue.id, venue.name)],
      answerHint: menu.cards.length ? publishedMenuAnswer(menu.cards)
        : menu.unavailable ? `I couldn't read the accepted menu at ${venue.name}.`
          : `No accepted menu item matches that request at ${venue.name}. Availability is unknown.`,
      ...(menu.unavailable ? { degraded: true } : {}),
    };
  }
  const now = ctx.now ?? Date.now();
  const read = await readCommunityPricesWithStatus(venue.id, now);
  const status = read.degraded ? "unavailable" : "ready";
  // The pint is the pub's one answer, as `venue_prices` and the map give it, and never the raw report.
  const { recordedVenue, pint } = !drinkCategory || drinkCategory === "beer"
    ? await venuePintAnswer(venue, read.prices, ctx)
    : { recordedVenue: null, pint: null };
  const rows = orderVenueDrinkPrices(
    [...read.prices.filter((price) => price.drinkCategory !== "beer"), ...(pint ? [pint] : [])],
    drinkCategory ?? DEFAULT_DRINK_LANE,
  ).filter((row) => !drinkCategory || row.category === drinkCategory);
  const listedPint = pint ? null : recordedVenue?.cheapestPrice ?? null;

  const cards: AskCard[] = rows.map((row, index) => ({
    key: `${venue.id}:drink-${index}`,
    venueId: venue.id,
    title: `${row.label} at ${venue.name}`,
    place: venue.area,
    note: "",
    price: row.price.priceGbp,
    provenance: PEOPLE_LOGGED,
  }));

  const listedProvenance: AskSource = { kind: "directory", label: listedPriceReceipt(recordedVenue ?? venue) };
  if (listedPint !== null) {
    cards.push({
      key: `${venue.id}:listed`,
      venueId: venue.id,
      title: `${venue.name} pint`,
      place: venue.area,
      note: "",
      price: listedPint,
      provenance: listedProvenance,
    });
  }

  cards.push(...menu.cards);
  const answerHint = venueDrinkAnswerHint({
    venue,
    drinkCategory,
    readDegraded: read.degraded,
    figures: rows.length + (listedPint === null ? 0 : 1),
    pintGbp: pint?.priceGbp ?? listedPint,
    menuReadAllowed,
    menu,
  });

  return {
    ok: true,
    tool: "venue_drinks",
    data: {
      venueId: venue.id,
      status,
      drinks: rows.map((row) => ({
        category: row.category,
        priceGbp: row.price.priceGbp,
        submittedAt: row.price.submittedAt,
        corroborated: drivesMap(row.price as CommunityPrice),
      })),
      listedPint,
      menu: menu.cards.map((card) => card.menuEvidence),
    },
    provenance: [
      ...(rows.length > 0 ? [PEOPLE_LOGGED] : []),
      ...(listedPint !== null ? [listedProvenance] : []),
      ...askCardSources(menu.cards),
    ],
    cards,
    priceEvidence: [
      ...rows.map((row, index) => communityCategoryEvidence(`${venue.id}:drink-${index}`, venue.id, row.price)),
      ...(listedPint !== null ? [listedPintEvidence(`${venue.id}:listed`, venue.id, listedPint)] : []),
      ...menu.cards.flatMap((card) => card.menuEvidence && card.price !== null
        ? [{ ...card.menuEvidence, cardKey: card.key, venueId: card.venueId, priceGbp: card.price }] : []),
    ],
    proposals: [openProposal(venue.id, venue.name)],
    answerHint,
    ...(read.degraded || menu.unavailable ? { degraded: true } : {}),
  };
}

// ---------------------------------------------------------------------------

export async function toolFindDesk(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  if (ctx.cityId === "london") return toolFindLondonDesk(args, ctx);

  const area = str(args.area) || null;
  const limit = limitOf(args.limit, 4, 6);
  const read = await loadDeskVenues(ctx.cityId);

  // The area word is resolved against the places list's OWN area values, the
  // same seam `cheapest_pint_near` uses, so the two tools agree on what an area
  // word means and no pub row is read to answer a desk ask.
  const resolvedArea = area ? matchArea(read.venues, area) : null;
  const matched = resolvedArea
    ? read.venues.filter((venue) => venue.area === resolvedArea)
    : area
      ? []
      : read.venues;

  if (matched.length === 0) {
    const reason: FindDeskEmptyReason =
      read.status === "unavailable"
        ? "unavailable"
        : read.venues.length === 0
          ? "none-anywhere"
          : "unknown-area";
    return {
      ok: read.status === "ready",
      tool: "find_desk",
      data: { area, status: read.status, places: [] },
      provenance: read.status === "ready" ? [DIRECTORY] : [],
      cards: [],
      proposals: [],
      answerHint: findDeskEmptyLine({ area, reason }),
      ...(read.status === "unavailable" ? { degraded: true } : {}),
    };
  }

  const places = matched.slice(0, limit);
  const cards: AskCard[] = places.map((place) => ({
    key: `desk:${place.id}`,
    venueId: place.id,
    title: place.name,
    place: place.area,
    note: findDeskRowNote({ area: place.area, kind: place.kind }),
    price: null,
    provenance: DIRECTORY,
  }));

  return {
    ok: true,
    tool: "find_desk",
    data: { area, status: read.status, places },
    provenance: [DIRECTORY],
    cards,
    proposals: cards
      .slice(0, 3)
      .map((card) => openProposal(card.venueId, card.title)),
    answerHint: `${places.length} place${places.length === 1 ? "" : "s"} to sit and work${resolvedArea ? ` in ${resolvedArea}` : ""}. No seat or wifi report on any of them yet.`,
  };
}

// ---------------------------------------------------------------------------

export async function toolReportOccupancy(
  args: AskToolArgs,
  ctx: AskToolContext,
): Promise<AskToolResult> {
  const venues = await loadConciergeVenues(ctx.cityId);
  const venueId = str(args.venueId);
  // A crowd report names the pub the drinker is standing in. "It's rammed in
  // Camden" names a borough, so it resolves to no pub and the answer asks
  // which one, rather than reading a report back at a pub down the road.
  const venueNameArg = str(args.venueName);
  const namesArea = venueNameArg
    ? matchArea(venues, venueNameArg) !== null
    : false;
  const venue =
    (venueId ? venues.find((v) => v.id === venueId) : null) ??
    (namesArea ? null : matchVenue(venues, venueNameArg, "strict"));

  const store = occupancyStoreState();
  const outcome = occupancyReportOutcome({
    venueId: venue?.id ?? "",
    venueName: venue?.name ?? "",
    level: args.level,
    store,
  });

  // Nothing is written here. A `proposed` outcome becomes a confirm-gated
  // proposal; the client POSTs `/api/venues/[id]/occupancy` on confirm.
  return {
    ok: outcome.status === "store-unbuilt" || outcome.status === "proposed",
    tool: "report_occupancy",
    data: { outcome, store },
    provenance: venue ? [DIRECTORY] : [],
    cards: [],
    proposals:
      outcome.status === "proposed"
        ? [
            {
              id: `occupancy:${outcome.venueId}:${outcome.level}`.slice(0, 80),
              kind: "report_occupancy" as const,
              label: `Log ${outcome.venueName} as ${OCCUPANCY_LEVEL_LABELS[outcome.level].toLowerCase()}`,
              venueId: outcome.venueId,
              level: outcome.level,
            },
          ]
        : [],
    answerHint: outcome.line,
  };
}
