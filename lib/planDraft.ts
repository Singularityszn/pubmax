import { cleanEventSchedule, type EventSchedule } from "@/lib/planEventSchedule";
import { parsePlanIntakeRequest, type PlanIntakeDraft } from "@/lib/planIntake";
import { cleanPlanStopCountSource, isPlanStopCount, MAX_PLAN_STOP_COUNT, type PlanStopCount, type PlanStopCountSource } from "@/lib/planStopCount";
import { cleanNightContextPatch, type NightContext } from "@/lib/nightPlanning";
import { DAY_MS } from "@/lib/dayMs";
import { CITIES, DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId, venueCityPrefix } from "@/lib/cityVenueIds";
import { nightAreaCityIdForSlug } from "@/lib/nightAreaSlugs";
import { LONDON_BOROUGHS } from "@/lib/boroughs";
import { NIGHT_PATCHES } from "@/lib/nightPatches";
import { PLANNING_INTENT_SOURCES, type PlanningIntentArea, type PlanningIntentSource } from "@/lib/planningIntent";

import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY } from "@/lib/planDraftStorage";
import { isRecord } from "@/lib/isRecord";

export { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY } from "@/lib/planDraftStorage";
const PLAN_DRAFT_STORAGE_VERSION = 2 as const;
const PLAN_DRAFT_MAX_RAW_BYTES = 20 * 1024;
const PLAN_DRAFT_TTL_MS = DAY_MS;
const PLAN_DRAFT_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

const PLAN_DRAFT_ORIGINS = [
  "manual",
  "template",
  "planning-intent",
] as const;

export type PlanDraftOrigin = (typeof PLAN_DRAFT_ORIGINS)[number];

/** One train line and its direct stops: `stops[a][b]` counts them from pub a to pub b. 0 when no direct train runs. */
export type TrainCrawl = { line: string; pubs: string[]; stops: number[][] };

export type StoredPlanDraft = {
  cityId?: CityId;
  eventSchedule?: EventSchedule;
  /** Only a random key. The selected friends live in this tab’s memory until sign-out. */
  friendDraftKey?: string;
  mysteryEnabled?: true;
  /** The train line this crawl follows. A saved plan does not keep it. */
  trainCrawl?: TrainCrawl;
  title: string;
  creatorName: string;
  startTime: string;
  conciergeQuery: string;
  stops: Array<{ key: number; venueId: string; venueName: string }>;
  /** Stop 1 belongs to a request that has no generated route yet. */
  provisionalStop?: true;
  /** The existing Session write time, retained for ordering this request in V1. */
  provisionalSavedAt?: string;
  explicitNightContext?: Partial<NightContext>;
  requestIntake?: PlanIntakeDraft;
  entryMode?: "wizard" | "manual";
  requestedStopCount?: PlanStopCount;
  requestedStopCountSource?: PlanStopCountSource;
  routeReference?: { savedAt: string; operationKey: string } | null;
  /** A stop the drinker added from What's on, which a route refresh keeps. */
  handPickedVenueId?: string;
  /** The hand-picked pub came from Add more pubs, so a refresh keeps the drinker's order. */
  handPickedSource?: "map-search";
  acceptedAnchor?: {
    venueId: string;
    source: PlanningIntentSource;
    cityId: CityId | null;
    acceptedArea: PlanningIntentArea;
    startsAt: string | null;
    expiresAt: string;
  };
};

type DraftLocation = Pick<StoredPlanDraft, "cityId" | "acceptedAnchor" | "explicitNightContext" | "stops">;

export function planDraftCityId(draft: DraftLocation | null): CityId | null {
  if (!draft) return null;
  const areaCity = nightAreaCityIdForSlug(draft.explicitNightContext?.nightArea ?? null);
  const stop = draft.stops.find(({ venueId }) => venueId && !isNationalBaseVenueId(venueId));
  const stopCity = stop ? cityIdFromVenueId(stop.venueId) ?? (venueCityPrefix(stop.venueId) ? null : DEFAULT_CITY_ID) : null;
  return draft.cityId ?? draft.acceptedAnchor?.cityId ?? areaCity ?? stopCity;
}

/** Only an empty draft can take its city from the incoming pub. */
export function planDraftAcceptsCity(draft: DraftLocation | null, cityId: CityId): boolean {
  const city = planDraftCityId(draft);
  return city ? city === cityId : !draft?.stops.some((stop) => stop.venueId.trim());
}

type PlanDraftEnvelopeV2 = {
  storageVersion: typeof PLAN_DRAFT_STORAGE_VERSION;
  savedAt: string;
  expiresAt: string;
  origin: PlanDraftOrigin;
  draft: StoredPlanDraft;
};

export type ParsedPlanDraft = {
  storageVersion: 1 | typeof PLAN_DRAFT_STORAGE_VERSION;
  savedAt: string | null;
  expiresAt: string | null;
  origin: PlanDraftOrigin;
  draft: StoredPlanDraft;
  legacy: boolean;
};

export type PlanDraftStorage = Pick<Storage, "getItem" | "setItem">;

export type PlanDraftWriteResult = {
  v1: boolean;
  v2: boolean;
  envelope: PlanDraftEnvelopeV2 | null;
};

const ENVELOPE_KEYS = [
  "storageVersion",
  "savedAt",
  "expiresAt",
  "origin",
  "draft",
] as const;
const DRAFT_KEYS = [
  "title",
  "creatorName",
  "startTime",
  "conciergeQuery",
  "stops",
] as const;
const STOP_KEYS = ["key", "venueId", "venueName"] as const;
const LEGACY_ACCEPTED_ANCHOR_KEYS = ["venueId", "source", "cityId", "acceptedArea", "startsAt"] as const;
const ACCEPTED_ANCHOR_KEYS = ["venueId", "source", "cityId", "acceptedArea", "startsAt", "expiresAt"] as const;

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => keys.includes(key));
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function boundedText(value: unknown, max: number): string | null {
  return typeof value === "string" && value.length <= max ? value : null;
}

function canonicalTimestamp(value: unknown): { value: string; time: number } | null {
  if (typeof value !== "string") return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) return null;
  return { value, time };
}

function parseAcceptedArea(area: unknown): PlanningIntentArea | undefined {
  return area === null
    ? null
    : isRecord(area)
      && ((hasExactKeys(area, ["kind", "id"]) && area.kind === "night-patch" && typeof area.id === "string" && NIGHT_PATCHES.some((patch) => patch.id === area.id))
        || (hasExactKeys(area, ["kind", "name"]) && area.kind === "borough" && typeof area.name === "string" && LONDON_BOROUGHS.includes(area.name)))
        ? area as PlanningIntentArea
        : undefined;
}

const OPTIONAL_DRAFT_KEYS = [
  "requestedStopCount", "requestedStopCountSource", "routeReference", "explicitNightContext", "requestIntake", "eventSchedule", "trainCrawl", "friendDraftKey", "mysteryEnabled",
  "entryMode", "provisionalStop", "provisionalSavedAt", "handPickedVenueId", "handPickedSource", "cityId", "acceptedAnchor",
];

/** The planner reads this by pub, so a wrong shape only loses the train. */
function isTrainCrawl(value: unknown): value is TrainCrawl {
  return isRecord(value) && typeof value.line === "string" && Array.isArray(value.pubs) && Array.isArray(value.stops);
}

function hasDraftKeys(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value).filter((key) => !OPTIONAL_DRAFT_KEYS.includes(key));
  return keys.length === DRAFT_KEYS.length && keys.every((key) => (DRAFT_KEYS as readonly string[]).includes(key));
}

export function parsePlanRouteReference(value: unknown): StoredPlanDraft["routeReference"] {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, ["savedAt", "operationKey"])) return undefined;
  const savedAt = canonicalTimestamp(value.savedAt)?.value;
  const operationKey = boundedText(value.operationKey, 120);
  return savedAt && operationKey?.trim() === operationKey && operationKey
    ? { savedAt, operationKey } : undefined;
}

export function parsePlanExplicitNightContext(value: unknown): Partial<NightContext> | undefined {
  if (!isRecord(value)) return undefined;
  if (value.stopCount !== undefined && !isPlanStopCount(value.stopCount)) return undefined;
  const patch = cleanNightContextPatch(value);
  if (!patch || Object.keys(value).some((key) => value[key] !== undefined && !Object.hasOwn(patch, key))) return undefined;
  return patch;
}

function parseRequestOptions(value: Record<string, unknown>, now: number): Pick<StoredPlanDraft, "requestedStopCount" | "requestedStopCountSource" | "routeReference" | "explicitNightContext" | "requestIntake" | "entryMode"> {
  const count = isPlanStopCount(value.requestedStopCount) ? value.requestedStopCount : undefined;
  const source = cleanPlanStopCountSource(value.requestedStopCountSource, count);
  const routeReference = parsePlanRouteReference(value.routeReference);
  const explicitNightContext = parsePlanExplicitNightContext(value.explicitNightContext);
  const requestIntake = parsePlanIntakeRequest(value.requestIntake, now);
  return {
    ...(explicitNightContext !== undefined ? { explicitNightContext } : {}),
    ...(requestIntake ? { requestIntake } : {}),
    ...(value.entryMode === "wizard" || value.entryMode === "manual" ? { entryMode: value.entryMode } : {}),
    ...(count !== undefined ? { requestedStopCount: count } : {}),
    ...(source ? { requestedStopCountSource: source } : {}),
    ...(routeReference !== undefined ? { routeReference } : {}),
  };
}

function parseProvisionalStop(
  value: Record<string, unknown>,
  stops: ReadonlyArray<{ venueId: string } | null>,
  now: number,
): Pick<StoredPlanDraft, "provisionalStop" | "provisionalSavedAt"> | null {
  if (value.provisionalStop === undefined) return value.provisionalSavedAt === undefined ? {} : null;
  if (value.provisionalStop !== true || stops.length !== 1 || !stops[0]?.venueId.trim()
    || (value.routeReference !== undefined && value.routeReference !== null)) return null;
  const savedAt = canonicalTimestamp(value.provisionalSavedAt);
  return savedAt && savedAt.time <= now + PLAN_DRAFT_MAX_FUTURE_SKEW_MS
    ? { provisionalStop: true, provisionalSavedAt: savedAt.value } : null;
}

function friendKey(value: unknown) {
  return typeof value === "string" && /^[a-f0-9-]{36}$/.test(value) ? { friendDraftKey: value } : {};
}

function parseStoredPlanDraft(value: unknown, exactKeys: boolean, now: number): StoredPlanDraft | null {
  if (
    !isRecord(value)
    || (exactKeys && !hasDraftKeys(value))
  ) return null;
  const title = boundedText(value.title, 200);
  const creatorName = boundedText(value.creatorName, 100);
  const startTime = boundedText(value.startTime, 40);
  const conciergeQuery = boundedText(value.conciergeQuery, 500);
  if (title === null || creatorName === null || startTime === null || conciergeQuery === null) return null;
  const cityId = value.cityId === undefined ? undefined
    : typeof value.cityId === "string" && Object.hasOwn(CITIES, value.cityId) ? value.cityId as CityId : null;
  if (cityId === null) return null;
  if (!Array.isArray(value.stops) || value.stops.length > 12) return null;
  // A request without stops may revoke a route, but cannot bind to one or hold a pub.
  if (value.stops.length === 0 && (value.acceptedAnchor !== undefined || parsePlanRouteReference(value.routeReference))) return null;

  const stops = value.stops.map((candidate, index) => {
    if (
      !isRecord(candidate)
      || (exactKeys && (!hasExactKeys(candidate, STOP_KEYS) || candidate.key !== index + 1))
    ) return null;
    const venueId = boundedText(candidate.venueId, 200);
    const venueName = boundedText(candidate.venueName, 200);
    if (venueId === null || venueName === null) return null;
    return { key: index + 1, venueId, venueName };
  });
  if (stops.some((stop) => stop === null)) return null;
  const provisional = parseProvisionalStop(value, stops, now);
  if (!provisional) return null;
  const handPicked = stops.some((stop) => stop?.venueId === value.handPickedVenueId)
    ? {
      handPickedVenueId: value.handPickedVenueId as string,
      ...(value.handPickedSource === "map-search" ? { handPickedSource: "map-search" as const } : {}),
    } : {};
  const eventSchedule = cleanEventSchedule(value.eventSchedule);
  const draft: StoredPlanDraft = {
    ...(cityId ? { cityId } : {}),
    title,
    creatorName,
    startTime,
    conciergeQuery,
    stops: stops as StoredPlanDraft["stops"],
    ...parseRequestOptions(value, now),
    ...provisional,
    ...handPicked,
    ...(eventSchedule && { eventSchedule }),
    ...friendKey(value.friendDraftKey),
    ...(value.mysteryEnabled === true && stops.length >= 2 && { mysteryEnabled: true as const }),
    ...(isTrainCrawl(value.trainCrawl) && { trainCrawl: value.trainCrawl }),
  };
  if (value.acceptedAnchor !== undefined) {
    const anchor = value.acceptedAnchor;
    if (!isRecord(anchor)) return null;
    if (hasExactKeys(anchor, LEGACY_ACCEPTED_ANCHOR_KEYS)) return draft;
    if (!hasExactKeys(anchor, ACCEPTED_ANCHOR_KEYS)) return null;
    const venueId = boundedText(anchor.venueId, 200);
    const source = typeof anchor.source === "string" && (PLANNING_INTENT_SOURCES as readonly string[]).includes(anchor.source)
      ? anchor.source as PlanningIntentSource
      : null;
    const cityId = anchor.cityId === null
      ? null
      : typeof anchor.cityId === "string" && Object.hasOwn(CITIES, anchor.cityId)
        ? anchor.cityId as CityId
        : undefined;
    const startsAt = anchor.startsAt === null ? null : canonicalTimestamp(anchor.startsAt)?.value;
    const expiresAt = canonicalTimestamp(anchor.expiresAt)?.value;
    const acceptedArea = parseAcceptedArea(anchor.acceptedArea);
    if (!venueId || !source || cityId === undefined || startsAt === undefined || acceptedArea === undefined || !expiresAt) return null;
    draft.acceptedAnchor = { venueId, source, cityId, acceptedArea, startsAt, expiresAt };
  }
  return draft;
}

export function appendMapPubToManualDraft(
  draft: StoredPlanDraft,
  pub: { venueId: string; venueName: string; cityId: CityId },
): StoredPlanDraft {
  if (!planDraftAcceptsCity(draft, pub.cityId) || !pub.venueId.trim()) return draft;
  if (draft.stops.some((stop) => stop.venueId === pub.venueId)) return draft;
  if (draft.stops.length >= MAX_PLAN_STOP_COUNT) return draft;
  const added = { key: draft.entryMode === "manual" ? draft.stops.length + 1 : 1, venueId: pub.venueId, venueName: pub.venueName };
  return {
    ...draft,
    cityId: pub.cityId,
    stops: draft.entryMode === "manual"
      ? [...draft.stops, added]
      : [added, ...draft.stops.map((stop, index) => ({ ...stop, key: index + 2 }))],
    handPickedVenueId: pub.venueId,
    handPickedSource: "map-search",
  };
}

function withoutExpiredAcceptedAnchor(draft: StoredPlanDraft, now: number): StoredPlanDraft {
  if (!draft.acceptedAnchor || now < Date.parse(draft.acceptedAnchor.expiresAt)) return draft;
  const unanchored = { ...draft };
  delete unanchored.acceptedAnchor;
  return unanchored;
}

/** Parse the unversioned session draft without inventing storage metadata. */
export function parsePlanDraft(raw: string | null, now = Date.now()): StoredPlanDraft | null {
  if (!raw || !Number.isFinite(now) || byteLength(raw) > PLAN_DRAFT_MAX_RAW_BYTES) return null;
  try {
    const draft = parseStoredPlanDraft(JSON.parse(raw), false, now);
    return draft ? withoutExpiredAcceptedAnchor(draft, now) : null;
  } catch {
    return null;
  }
}

function parsePlanDraftV2(
  raw: string | null,
  now = Date.now(),
): ParsedPlanDraft | { expiredDraft: unknown } | null {
  if (!raw || !Number.isFinite(now) || byteLength(raw) > PLAN_DRAFT_MAX_RAW_BYTES) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !hasExactKeys(value, ENVELOPE_KEYS)) return null;
    if (value.storageVersion !== PLAN_DRAFT_STORAGE_VERSION) return null;
    if (!(PLAN_DRAFT_ORIGINS as readonly unknown[]).includes(value.origin)) return null;
    const savedAt = canonicalTimestamp(value.savedAt);
    const expiresAt = canonicalTimestamp(value.expiresAt);
    if (!savedAt || !expiresAt) return null;
    if (savedAt.time > now + PLAN_DRAFT_MAX_FUTURE_SKEW_MS) return null;
    if (expiresAt.time !== savedAt.time + PLAN_DRAFT_TTL_MS) return null;
    if (now >= expiresAt.time) return { expiredDraft: value.draft };
    const parsedDraft = parseStoredPlanDraft(value.draft, true, now);
    const draft = parsedDraft ? withoutExpiredAcceptedAnchor(parsedDraft, now) : null;
    if (!draft || (draft.provisionalSavedAt !== undefined && draft.provisionalSavedAt !== savedAt.value)) return null;
    return {
      storageVersion: PLAN_DRAFT_STORAGE_VERSION,
      savedAt: savedAt.value,
      expiresAt: expiresAt.value,
      origin: value.origin as PlanDraftOrigin,
      draft,
      legacy: false,
    };
  } catch {
    return null;
  }
}

/**
 * The composer compares both copies. The rollback copy expires with the envelope
 * that wrote it. A different rollback copy is later work, so it stays.
 */
export function parsePlanDraftCopies(
  rawV2: string | null | undefined,
  rawV1: string | null | undefined,
  now = Date.now(),
) {
  const parsedV2 = parsePlanDraftV2(rawV2 ?? null, now);
  const legacyDraftMissing = rawV1 === null;
  const expired = parsedV2 !== null && "expiredDraft" in parsedV2;
  if (expired && (!rawV1 || rawV1 === JSON.stringify(parsedV2.expiredDraft))) {
    return { plan: null, legacyDraft: null, legacyDraftMissing };
  }
  const v2 = expired ? null : parsedV2;
  const legacyDraft = parsePlanDraft(rawV1 ?? null, now);
  if (rawV1 === undefined || rawV2 === undefined) return { plan: null, legacyDraft, legacyDraftMissing };
  const plan: ParsedPlanDraft | null = v2 ?? (legacyDraft && {
    storageVersion: 1,
    savedAt: null,
    expiresAt: null,
    origin: "manual",
    draft: legacyDraft,
    legacy: true,
  });
  return { plan, legacyDraft, legacyDraftMissing };
}

export function parsePlanDraftEnvelope(
  rawV2: string | null,
  rawV1: string | null,
  now = Date.now(),
): ParsedPlanDraft | null {
  return parsePlanDraftCopies(rawV2, rawV1, now).plan;
}

export function readPlanDraftEnvelope(
  storage: PlanDraftStorage | null,
  now = Date.now(),
): ParsedPlanDraft | null {
  if (!storage) return null;
  try {
    return parsePlanDraftEnvelope(
      storage.getItem(PLAN_DRAFT_V2_KEY),
      storage.getItem(PLAN_DRAFT_KEY),
      now,
    );
  } catch {
    return null;
  }
}

/** Prepare the exact draft used by both writes and their byte readback. */
export function canonicalPlanDraftForWrite(draft: StoredPlanDraft, now: number): StoredPlanDraft | null {
  const savedAt = new Date(now);
  if (!Number.isFinite(savedAt.getTime())) return null;
  const input = draft.provisionalStop ? { ...draft, provisionalSavedAt: savedAt.toISOString() } : draft;
  const parsed = parseStoredPlanDraft(input, false, now);
  return parsed ? withoutExpiredAcceptedAnchor(parsed, now) : null;
}

/** Explicit writes migrate forward while retaining V1 compatibility for rollback. */
export function writePlanDraftEnvelope(
  draft: StoredPlanDraft,
  origin: PlanDraftOrigin,
  storage: PlanDraftStorage | null,
  now = Date.now(),
  options: { requireV1?: boolean } = {},
): PlanDraftWriteResult {
  const canonical = canonicalPlanDraftForWrite(draft, now);
  const savedAt = new Date(now);
  const expiresAt = new Date(now + PLAN_DRAFT_TTL_MS);
  if (
    !storage
    || !canonical
    || !(PLAN_DRAFT_ORIGINS as readonly unknown[]).includes(origin)
    || !Number.isFinite(savedAt.getTime())
    || !Number.isFinite(expiresAt.getTime())
  ) return { v1: false, v2: false, envelope: null };

  const envelope: PlanDraftEnvelopeV2 = {
    storageVersion: PLAN_DRAFT_STORAGE_VERSION,
    savedAt: savedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    origin,
    draft: canonical,
  };
  const rawV1 = JSON.stringify(canonical);
  const rawV2 = JSON.stringify(envelope);
  if (byteLength(rawV1) > PLAN_DRAFT_MAX_RAW_BYTES || byteLength(rawV2) > PLAN_DRAFT_MAX_RAW_BYTES) {
    return { v1: false, v2: false, envelope: null };
  }

  let v1 = false;
  let v2 = false;
  try {
    storage.setItem(PLAN_DRAFT_KEY, rawV1);
    v1 = !options.requireV1 || storage.getItem(PLAN_DRAFT_KEY) === rawV1;
  } catch {}
  if (options.requireV1 && !v1) return { v1: false, v2: false, envelope: null };
  try {
    storage.setItem(PLAN_DRAFT_V2_KEY, rawV2);
    v2 = true;
  } catch {
    // Storage failures remain non-destructive; existing values stay available.
  }
  return { v1, v2, envelope: v2 ? envelope : null };
}
