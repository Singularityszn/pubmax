// Read-side store for the What's-On layer (Task B1). Baseline is the bundled
// static files (public/data/whats_on/*), live is an injectable CityMCP
// things_to_do merge. Fail-soft everywhere: a live-fetch throw degrades to
// baseline-only, never an error to the caller.

import { haversineKm } from "@/lib/haversine";
import { compareListingStartState } from "@/lib/listingTiming";
import { canonicalOutVenueId } from "@/lib/out/venueId";
import {
  attachOutVenues,
  placeOutListings,
  isOutVenueId,
  type OutVenueMatchIndex,
} from "@/lib/out/venueMatch";
import { limitFixturePubs } from "@/lib/tonightOutListings";
import { groupTonightListings } from "@/lib/tonightListGrouping";
import {
  bundledGeneratedAt,
  dedupeKey,
  filterByKind,
  filterNotPast,
  filterTonight,
  parseWhatsOnRows,
  type WhatsOnKind,
  type WhatsOnKindObservedAt,
  type WhatsOnRow,
} from "@/lib/whatsOn";
import { mapThingsToDoToRows } from "@/lib/whatsOnCitymcp";
import { fetchThingsToDo, type ThingsToDoResult } from "@/lib/citymcp/client";
import rawQuizLondon from "../public/data/whats_on/quiz_london.json";
import rawDealsLondon from "../public/data/whats_on/deals_london.json";
import rawSportFixtures from "../public/data/whats_on/sport_fixtures.json";
import rawMusicLondon from "../public/data/whats_on/music_london.json";
import rawEventsLondon from "../public/data/whats_on/events_london.json";

const BASELINE_DATASETS: unknown[] = [
  rawQuizLondon,
  rawDealsLondon,
  rawSportFixtures,
  rawMusicLondon,
  rawEventsLondon,
];

const GREATER_LONDON_BOUNDS = {
  minLat: 51.2868,
  maxLat: 51.6919,
  minLng: -0.5103,
  maxLng: 0.334,
} as const;

const londonVerifiedRows = new WeakSet<WhatsOnRow>();

function filterLondonDefaultRows(rows: WhatsOnRow[]): WhatsOnRow[] {
  return rows.filter((row) => {
    if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) {
      return londonVerifiedRows.has(row) || Boolean(row.area);
    }
    return (
      (row.lat as number) >= GREATER_LONDON_BOUNDS.minLat &&
      (row.lat as number) <= GREATER_LONDON_BOUNDS.maxLat &&
      (row.lng as number) >= GREATER_LONDON_BOUNDS.minLng &&
      (row.lng as number) <= GREATER_LONDON_BOUNDS.maxLng
    );
  });
}

// Parse a bundled file with `now` fixed to the file's own generatedAt, so a row
// whose observedAt equals generatedAt is never rejected as "future" (mirrors the
// drink-updates pattern). The helper itself is shared (lib/whatsOn.ts) because
// /api/out reads the same files the same way.
const generatedAtOf = bundledGeneratedAt;

function canonicalPastIso(value: unknown, now: number): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms > now) return null;
  return new Date(ms).toISOString();
}

function rowsOf(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "object" || raw === null) return [];
  const rows = (raw as { rows?: unknown }).rows;
  return Array.isArray(rows) ? rows : [];
}

// The freshest confirmation the bundled inventory can show for itself.
//
// This used to answer the OLDEST contributing dataset, which meant one dataset
// nobody had rebuilt since July dated the whole page - the Tonight header read
// "Checked 18 Jul" off the July quiz file while the deals file beside it had
// been rebuilt that morning. Captain decision 2026-08-10: the stamp reports the
// freshest confirmation actually available at request time.
//
// The clause that keeps it honest is that a stamp about ONE source still comes
// from that source (see `WhatsOnKindObservedAt` below), so a July lane still
// says July. Nothing here invents a time: every candidate is a date somebody
// wrote into an artifact, and an empty sidecar contributes nothing because it
// serves no rows.
function baselineSourceObservedAt(now: number = Date.now()): string | null {
  const generated = BASELINE_DATASETS.flatMap((raw) => {
    if (rowsOf(raw).length === 0) return [];
    const value = canonicalPastIso((raw as { generatedAt?: unknown }).generatedAt, now);
    return value ? [value] : [];
  });
  return freshestIso(generated);
}

/** Freshest of a list of canonical ISO strings, or null when there are none. */
function freshestIso(values: Array<string | null>): string | null {
  let best: string | null = null;
  for (const value of values) {
    if (value === null) continue;
    if (best === null || Date.parse(value) > Date.parse(best)) best = value;
  }
  return best;
}

// Validated + de-duped baseline rows from every bundled whats_on rows file.
// Attribute sidecars are deliberately excluded; they carry no startsAt.
export function loadBaselineWhatsOn(): WhatsOnRow[] {
  const quiz = parseWhatsOnRows(rawQuizLondon, generatedAtOf(rawQuizLondon));
  const deals = parseWhatsOnRows(rawDealsLondon, generatedAtOf(rawDealsLondon));
  const sportFixtures = parseWhatsOnRows(rawSportFixtures, generatedAtOf(rawSportFixtures));
  const music = parseWhatsOnRows(rawMusicLondon, generatedAtOf(rawMusicLondon));
  const events = parseWhatsOnRows(rawEventsLondon, generatedAtOf(rawEventsLondon));
  for (const row of [...quiz, ...deals, ...music, ...events]) {
    londonVerifiedRows.add(row);
  }
  const byKey = new Map<string, WhatsOnRow>();
  for (const row of [...quiz, ...deals, ...sportFixtures, ...music, ...events]) {
    const key = dedupeKey(row);
    const existing = byKey.get(key);
    if (!existing || Date.parse(row.observedAt) > Date.parse(existing.observedAt)) {
      byKey.set(key, row);
    }
  }
  return Array.from(byKey.values());
}

// derived < listed < confirmed: a cross-referenced inference never outranks
// an actual listing or confirmation on collision.
const CONFIDENCE_RANK: Record<WhatsOnRow["confidence"], number> = {
  confirmed: 2,
  listed: 1,
  derived: 0,
};

// Union baseline + live, de-duped by the same (place, kind, startsAt) key. A
// confirmed baseline row beats a listed live row on collision; otherwise the
// freshest observedAt wins.
export function mergeWhatsOn(baseline: WhatsOnRow[], live: WhatsOnRow[]): WhatsOnRow[] {
  const byKey = new Map<string, WhatsOnRow>();
  for (const row of [...baseline, ...live]) {
    const key = dedupeKey(row);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, row);
      continue;
    }
    const rankDelta = CONFIDENCE_RANK[row.confidence] - CONFIDENCE_RANK[existing.confidence];
    if (rankDelta > 0) byKey.set(key, row);
    else if (rankDelta === 0 && Date.parse(row.observedAt) > Date.parse(existing.observedAt)) {
      byKey.set(key, row);
    }
  }
  return Array.from(byKey.values());
}

export type WhatsOnSourceFreshnessKind =
  | "provider-observed"
  | "dataset-generated"
  | "unknown";

export type WhatsOnLocalityBasis =
  | "live-location"
  | "remembered-patch"
  | "remembered-borough"
  | "london-default";

export type LoadWhatsOnParams = {
  kind?: WhatsOnKind;
  window?: "tonight";
  near?: { lat: number; lng: number };
  limit?: number;
  localityBasis?: WhatsOnLocalityBasis;
  /** Keep only rows with a venue identity accepted by the Out matcher. */
  pubOnly?: boolean;
  venueMatchIndex?: OutVenueMatchIndex;
};

type FetchLiveArgs = { now: number; area?: string; limit?: number };
type FetchLiveResult = {
  rows: WhatsOnRow[];
  sourceObservedAt: string | null;
  stale?: boolean;
};
export type FetchLive = (args: FetchLiveArgs) => Promise<WhatsOnRow[] | FetchLiveResult>;

export type LoadWhatsOnDeps = {
  now?: number;
  loadBaseline?: () => WhatsOnRow[];
  baselineSourceObservedAt?: string | null;
  baselineProviderObservedAt?: string | null;
  fetchLive?: FetchLive;
  /**
   * How long a render may wait for the DEFAULT live lane before serving the
   * bundled spine. Defaults to WHATS_ON_LIVE_RENDER_DEADLINE_MS; pass 0 to wait
   * for as long as the provider takes, which is what a cron or a refresh script
   * wants and never what a page render wants. Ignored when `fetchLive` is
   * injected, which keeps its own unbounded wait.
   */
  liveDeadlineMs?: number;
  /** Fetch for the default CityMCP lane. Ignored when `fetchLive` is injected. */
  fetchImpl?: typeof fetch;
};

// Default live layer: CityMCP things_to_do mapped to whats-on rows. Final user
// limits are deliberately NOT forwarded to the provider call: the complete
// inventory must survive through grouping before the response limit is applied.
function cityMcpFetchLive(fetchImpl?: typeof fetch): FetchLive {
  return async ({ now, area }) => {
    const result: ThingsToDoResult = await fetchThingsToDo({
      window: "tonight",
      ...(area ? { area } : {}),
      ...(fetchImpl ? { fetchImpl } : {}),
    });
    return {
      rows: mapThingsToDoToRows(result, { now }),
      sourceObservedAt: canonicalPastIso(result.asOf, now),
      stale: result.stale === true,
    };
  };
}

const defaultFetchLive: FetchLive = cityMcpFetchLive();

/**
 * How long a PAGE RENDER may wait for the live What's-On top-up before it
 * serves the bundled spine instead.
 *
 * `defaultFetchLive` is a JSON-RPC POST to CityMCP, a third party we do not
 * control, with its own 10s timeout and one retry. It sat unbounded on the
 * server render of `/today` (dynamic per request when this was measured; an
 * ISR regeneration since 2026-09-05), so a cold provider call WAS the route's
 * response time: measured at 465 ms on a cold process and
 * 179 ms warm, against a 150 ms budget, while every other read on that render
 * finished inside 140 ms.
 *
 * This is the same deal `WEATHER_TOP_UP_RENDER_DEADLINE_MS` already strikes for
 * the sibling third-party lane on the same route, and for the same reason. Past
 * the deadline the reader gets the bundled baseline, which is the spine anyway,
 * and the top-up KEEPS RUNNING on the single-flight latch below and fills the
 * provider's own 5 minute cache, so the next reader serves what it brought back.
 * Nothing is fabricated either way, and a lane that did not answer is still
 * reported honestly through `revalidation`.
 *
 * The value is the route ceiling itself (docs/PERFORMANCE_BUDGETS.md): the live
 * lane may never be the reason `/today` misses its budget.
 */
export const WHATS_ON_LIVE_RENDER_DEADLINE_MS = 150;

/**
 * What the live lane did. THREE outcomes, never two: a provider that answered,
 * a provider that FAILED, and a provider we stopped waiting for. The last is a
 * fact about our budget rather than about the provider, so it is never reported
 * as an outage.
 */
type LiveTopUpOutcome =
  | { kind: "answered"; value: FetchLiveResult }
  | { kind: "failed" }
  | { kind: "lapsed" };

/**
 * Single-flight latch for the live top-up, keyed by the args the lane is asked
 * for. While one render is waiting on a call, a concurrent render shares it
 * rather than opening a second POST; a render that gives up at the deadline
 * leaves the call running so it still warms the provider's own cache for the
 * next one.
 */
const inFlightLive = new Map<string, Promise<LiveTopUpOutcome>>();

/**
 * Run the live lane on the shared latch and wait at most `deadlineMs` for it.
 * A deadline of 0 waits for as long as the provider takes, which is what a cron
 * or a refresh script wants and never what a page render wants. The top-up
 * itself is never cancelled.
 */
async function liveTopUpWithinDeadline(
  fetchLive: FetchLive,
  args: FetchLiveArgs,
  deadlineMs: number,
): Promise<LiveTopUpOutcome> {
  const key = JSON.stringify([args.area ?? null]);
  let pending = inFlightLive.get(key);
  if (!pending) {
    pending = Promise.resolve()
      .then(() => fetchLive(args))
      .then(
        (result): LiveTopUpOutcome => ({
          kind: "answered",
          value: normaliseLiveResult(result, args.now),
        }),
      )
      // A throw here is the provider failing, and it is reported as that. The
      // catch also keeps it from surfacing as an unhandled rejection once a
      // render has stopped waiting.
      .catch((): LiveTopUpOutcome => ({ kind: "failed" }))
      .finally(() => {
        inFlightLive.delete(key);
      });
    inFlightLive.set(key, pending);
  }
  if (deadlineMs <= 0) return pending;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const lapsed = new Promise<LiveTopUpOutcome>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "lapsed" }), deadlineMs);
    // Do not hold a Node process open for a deadline nobody is waiting on.
    timer.unref?.();
  });
  try {
    return await Promise.race([pending, lapsed]);
  } finally {
    clearTimeout(timer);
  }
}

/** Test-only: clear the live single-flight latch between hermetic cases. */
export function __resetWhatsOnLiveTopUp(): void {
  inFlightLive.clear();
}

type WhatsOnReadStatus = "ready" | "degraded";

export type LoadWhatsOnResult = {
  rows: WhatsOnRow[];
  /** Whether the bundled read answered. A throw is degraded, never "nothing on". */
  readStatus: WhatsOnReadStatus;
  servedAt: string;
  revalidation:
    | { status: "measured" }
    | {
        status: "unmeasured";
        /**
         * Three findings, three names. A provider that FAILED is not a provider
         * we chose not to WAIT for, and neither is a bundled read that could not
         * run. The freshness cron refuses to stamp on all three, but merging
         * them would hide a slow third party behind an outage that never
         * happened (docs/agents freshness rule: an unmeasurable feed may never
         * read as fresh, and it may never read as a failure either).
         */
        reason:
          | "live-provider-failed"
          | "live-provider-deadline"
          | "baseline-read-failed";
      };
  sourceObservedAt: string | null;
  sourceFreshnessKind: WhatsOnSourceFreshnessKind;
  kindObservedAt: WhatsOnKindObservedAt;
  localityBasis: WhatsOnLocalityBasis;
  /** Compatibility alias for pre-L15 clients. It is source time, never request time. */
  asOf: string | null;
};

function normaliseLiveResult(
  result: WhatsOnRow[] | FetchLiveResult,
  now: number,
): FetchLiveResult {
  if (Array.isArray(result)) {
    const observed = result
      .map((row) => canonicalPastIso(row.observedAt, now))
      .filter((value): value is string => value !== null);
    return {
      rows: result,
      sourceObservedAt:
        observed.length === 0
          ? null
          : observed.reduce((latest, value) =>
              Date.parse(value) > Date.parse(latest) ? value : latest,
            ),
    };
  }
  return {
    rows: Array.isArray(result.rows) ? result.rows : [],
    sourceObservedAt: canonicalPastIso(result.sourceObservedAt, now),
    stale: result.stale === true,
  };
}

function flattenGroupsBeforeLimit(
  rows: WhatsOnRow[],
  near: { lat: number; lng: number } | null,
  limit: number | undefined,
  now: number,
): WhatsOnRow[] {
  // Group the full inventory (locality ordering plus family diversity) BEFORE
  // the caller's limit, so the limit selects whole families, not raw rows. Each
  // selected family is flattened back to hero + alternates so the shipped client
  // expander keeps its complete venue inventory.
  const groups = groupTonightListings(rows, near).sort((a, b) =>
    compareListingStartState(a.row, b.row, now),
  );
  const selected = typeof limit === "number" && limit > 0 ? groups.slice(0, limit) : groups;
  return selected.flatMap((group) => [group.row, ...group.alternates]);
}

function markVerifiedLondonRows(rows: WhatsOnRow[], trusted: boolean): void {
  if (!trusted) return;
  for (const row of rows) {
    if (canonicalOutVenueId(row.venueId) !== null || Boolean(row.area)) {
      londonVerifiedRows.add(row);
    }
  }
}

function filterRowsForRequest(
  rows: WhatsOnRow[],
  params: LoadWhatsOnParams,
  now: number,
): WhatsOnRow[] {
  let filtered = rows;
  if (!params.near && (params.localityBasis ?? "london-default") === "london-default") {
    filtered = filterLondonDefaultRows(filtered);
  }
  if (params.kind) filtered = filterByKind(filtered, params.kind);
  if (params.window === "tonight") filtered = filterTonight(filtered, now);
  if (params.pubOnly) {
    filtered = filtered.filter((row) => {
      const venueId = canonicalOutVenueId(row.venueId);
      return venueId !== null && params.venueMatchIndex !== undefined
        ? isOutVenueId(params.venueMatchIndex, venueId)
        : false;
    });
  }
  if (params.near) filtered = sortByNear(filtered, params.near);
  if (params.pubOnly) filtered = limitFixturePubs(filtered, params.near !== undefined);

  if (params.window === "tonight") {
    return flattenGroupsBeforeLimit(
      filtered,
      params.near ?? null,
      params.limit,
      now,
    );
  }
  return typeof params.limit === "number" && params.limit > 0
    ? filtered.slice(0, params.limit)
    : filtered;
}

/**
 * The live lane, and what we are entitled to SAY about how it went.
 *
 * Lifted out of `loadWhatsOn` so the deadline, the latch and the three outcomes
 * are read in one place rather than as three more branches in a function that
 * was already at the complexity ceiling.
 */
async function resolveLiveLane(
  deps: LoadWhatsOnDeps,
  now: number,
): Promise<{ live: FetchLiveResult; revalidation: LoadWhatsOnResult["revalidation"] }> {
  const empty: FetchLiveResult = { rows: [], sourceObservedAt: null };
  const providerFailed: LoadWhatsOnResult["revalidation"] = {
    status: "unmeasured",
    reason: "live-provider-failed",
  };
  const settle = (live: FetchLiveResult) => ({
    live,
    // A provider serving its own last-known-good copy is reporting an upstream
    // failure it survived, which is the existing rule and is unchanged.
    revalidation: live.stale ? providerFailed : ({ status: "measured" } as const),
  });

  // Do not pass params.limit. Grouping needs the provider's full inventory.
  // An INJECTED lane is a test double or a caller that owns its own budget, so
  // it keeps the unbounded wait it always had. Only the DEFAULT lane, the live
  // CityMCP POST, is held to a render deadline and shared on the latch.
  if (deps.fetchLive) {
    try {
      const live = normaliseLiveResult(await deps.fetchLive({ now }), now);
      markVerifiedLondonRows(live.rows, false);
      return settle(live);
    } catch {
      return { live: empty, revalidation: providerFailed };
    }
  }

  const outcome = await liveTopUpWithinDeadline(
    deps.fetchImpl ? cityMcpFetchLive(deps.fetchImpl) : defaultFetchLive,
    { now, area: "London" },
    deps.liveDeadlineMs ?? WHATS_ON_LIVE_RENDER_DEADLINE_MS,
  );
  // Every outcome leaves the bundled spine standing; what differs is what we
  // are entitled to say about it.
  if (outcome.kind === "failed") return { live: empty, revalidation: providerFailed };
  if (outcome.kind === "lapsed") {
    // Not an outage: the lane is still running on the latch and will fill the
    // provider's own cache for the next reader. Say exactly that.
    return {
      live: empty,
      revalidation: { status: "unmeasured", reason: "live-provider-deadline" },
    };
  }
  markVerifiedLondonRows(outcome.value.rows, true);
  return settle(outcome.value);
}

// Orchestrator: baseline union live (fail-soft), remove ended rows, apply the
// service window and locality ordering, group exact offer families, then apply
// the final card limit. Reads never present servedAt as source freshness.
export async function loadWhatsOn(
  params: LoadWhatsOnParams = {},
  deps: LoadWhatsOnDeps = {},
): Promise<LoadWhatsOnResult> {
  const now = deps.now ?? Date.now();
  const servedAt = new Date(now).toISOString();
  let readStatus: WhatsOnReadStatus = "ready";
  let baseline: WhatsOnRow[] = [];
  let baselineProviderObservedAt: string | null =
    deps.baselineProviderObservedAt === undefined
      ? null
      : canonicalPastIso(deps.baselineProviderObservedAt, now);
  try {
    if (deps.loadBaseline) {
      baseline = deps.loadBaseline();
    } else {
      const bundled = loadBaselineWhatsOn();
      try {
        const { loadServedWhatsOnListingsWithFreshness } = await import(
          "@/lib/whatsOnListings.server"
        );
        const served = await loadServedWhatsOnListingsWithFreshness({
          bundled,
          now,
          kind: params.kind,
          window: params.window,
        });
        baseline = served.rows;
        if (served.readStatus === "degraded") readStatus = "degraded";
        // Bundled files and the durable store are both populated by the bounded
        // London refresh pipeline. A venue-resolved recurring row may not carry
        // coordinates, but that omission must not erase its London provenance.
        markVerifiedLondonRows(baseline, true);
        baselineProviderObservedAt = canonicalPastIso(served.providerObservedAt, now);
      } catch (error) {
        readStatus = "degraded";
        console.warn(
          "[whats-on] durable listing read failed; using bundled fallback:",
          error instanceof Error ? error.message : String(error),
        );
        baseline = bundled;
      }
    }
  } catch (err) {
    // A bundled read that threw is a fact about US, never a quiet night. It is
    // reported twice on purpose: `readStatus` for the surfaces that word an
    // answer, and `revalidation` for the freshness cron, which stamps a feed on
    // a measured read and would otherwise record zero rows as an observation.
    readStatus = "degraded";
    baseline = [];
    console.warn(
      "[whats-on] baseline read failed; serving degraded:",
      err instanceof Error ? err.message : String(err),
    );
  }
  const datasetObservedAt =
    deps.baselineSourceObservedAt === undefined
      ? deps.loadBaseline
        ? null
        : baselineSourceObservedAt(now)
      : canonicalPastIso(deps.baselineSourceObservedAt, now);

  const lane = await resolveLiveLane(deps, now);
  const live = lane.live;
  // The baseline is the spine. A read that could not run leaves nothing to
  // measure, whatever the live layer managed, so it wins the report.
  const revalidation: LoadWhatsOnResult["revalidation"] =
    readStatus === "degraded"
      ? { status: "unmeasured", reason: "baseline-read-failed" }
      : lane.revalidation;

  // Bundled rows were matched by the refresh pipeline, with its stronger
  // address/postcode evidence. An unresolved bundled row must stay unresolved
  // until the next refresh; the request-time matcher is only for live rows.
  const permittedRow = (row: WhatsOnRow) =>
    !(row.kind === "sport" && row.id.startsWith("sport-fixture-tsdb-"));
  const permittedBaseline = baseline.filter(permittedRow);
  const baselineForRequest = params.venueMatchIndex
    ? placeOutListings(permittedBaseline, params.venueMatchIndex).rows
    : permittedBaseline;
  if (!deps.loadBaseline) markVerifiedLondonRows(baselineForRequest, true);
  const permittedLiveRows = live.rows.filter(permittedRow);
  const liveForRequest = params.venueMatchIndex
    ? attachOutVenues(permittedLiveRows, params.venueMatchIndex).rows
    : permittedLiveRows;

  const rows = filterRowsForRequest(
    filterNotPast(mergeWhatsOn(baselineForRequest, liveForRequest), now),
    params,
    now,
  );

  // Which of the rows we are about to serve may DATE themselves.
  //
  // A bundled row's observedAt was written into an artifact by a refresh that
  // really ran, so it is evidence. A LIVE row's is not: mapThingsToDoToRows
  // falls back to the request instant when the provider omits its own
  // timestamp, so a live row can date itself "now" with nobody having checked
  // anything. The live layer speaks only through its own sourceObservedAt.
  const liveRows = new Set(liveForRequest);
  const kindObservedAt: WhatsOnKindObservedAt = {};
  const bundledRowTimes: Array<string | null> = [];
  for (const row of rows) {
    const fromLive = liveRows.has(row);
    // A bundled row dates itself. A live row is dated by the provider's own
    // stated observation or not at all, so a kind carried entirely by the live
    // layer is still datable when the provider said when it looked.
    const observed = fromLive ? live.sourceObservedAt : canonicalPastIso(row.observedAt, now);
    if (!observed) continue;
    if (!fromLive) bundledRowTimes.push(observed);
    const held = kindObservedAt[row.kind];
    if (!held || Date.parse(observed) > Date.parse(held)) kindObservedAt[row.kind] = observed;
  }

  // The freshest confirmation available at request time, across the artifacts'
  // own build dates, the rows this answer actually carries, and the live
  // provider's stated observation. Never the request instant: `servedAt` is a
  // separate field and stays out of this.
  const bundledObservedAt = freshestIso([datasetObservedAt, ...bundledRowTimes]);
  const providerObservedAt = freshestIso([live.sourceObservedAt, baselineProviderObservedAt]);
  let sourceObservedAt: string | null = null;
  let sourceFreshnessKind: WhatsOnSourceFreshnessKind = "unknown";
  if (baselineProviderObservedAt) {
    sourceObservedAt = providerObservedAt;
    sourceFreshnessKind = "provider-observed";
  } else if (
    providerObservedAt &&
    (!bundledObservedAt || Date.parse(providerObservedAt) >= Date.parse(bundledObservedAt))
  ) {
    sourceObservedAt = providerObservedAt;
    sourceFreshnessKind = "provider-observed";
  } else if (bundledObservedAt) {
    sourceObservedAt = bundledObservedAt;
    sourceFreshnessKind = "dataset-generated";
  }

  const localityBasis = params.near
    ? (params.localityBasis ?? "live-location")
    : (params.localityBasis ?? "london-default");

  return {
    rows,
    readStatus,
    servedAt,
    revalidation,
    sourceObservedAt,
    sourceFreshnessKind,
    kindObservedAt,
    localityBasis,
    asOf: sourceObservedAt,
  };
}

// Ascending haversine sort; rows without coords sort last (stable among each
// other). Coordinates follow the app's [lng, lat] haversine convention.
function sortByNear(rows: WhatsOnRow[], near: { lat: number; lng: number }): WhatsOnRow[] {
  const distance = (row: WhatsOnRow): number => {
    if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) return Number.POSITIVE_INFINITY;
    return haversineKm([row.lng as number, row.lat as number], [near.lng, near.lat]);
  };
  return [...rows]
    .map((row, idx) => ({ row, idx, d: distance(row) }))
    .sort((a, b) => a.d - b.d || a.idx - b.idx)
    .map((x) => x.row);
}
