import { outDayWindow } from "@/lib/out/dayWindow";
import { isOutDate, outDates, parseOutDate } from "@/lib/out/days";
import { after } from "next/server";
import rawEventsLondon from "../../public/data/whats_on/events_london.json";
import { eventIdentityKey } from "@/lib/whatsOnRowShape.mjs";
import type { WhatsOnListingLane } from "@/lib/whatsOnListingStore";
import { CITIES, parseCityId, type CityId } from "@/lib/cities";
import type { EventsProvider, ProviderListings } from "@/lib/events/provider";
import { createTicketmasterProvider } from "@/lib/events/ticketmaster";
import { log } from "@/lib/log";
import { haversineKm } from "@/lib/haversine";
import { compareListingStartState } from "@/lib/listingTiming";
import { filterTonightPubSurfaceRows, limitFixturePubs } from "@/lib/tonightOutListings";
import { isVibesListing, isVibesListingForTonight } from "@/lib/vibesListingPresentation";
import { eventIsInCity, fillEventArea } from "@/lib/out/eventArea";
import { outSourceAttribution } from "@/lib/out/attribution";
import { canonicalOutVenueId } from "@/lib/out/venueId";
import {
  OUT_PROVIDER_SOURCES,
  placeOutListings,
  type OutVenueMatchIndex,
  type OutVenueMatchStatus,
} from "@/lib/out/venueMatch";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import {
  MAX_OUT_EVENTS,
  MAX_OUT_NIGHT_EVENTS,
  OUT_DAYS,
  OUT_UNMATCHED_PLACES_SHOWN,
  type OutDay,
  type OutProviderReport,
  type OutQuery,
  type OutResponse,
  type OutStatus,
} from "@/lib/out/types";
import {
  bundledGeneratedAt,
  dedupeKey,
  dedupeRows,
  filterNotPast,
  parseWhatsOnRows,
  rowStatedInterval,
  type WhatsOnRow,
} from "@/lib/whatsOn";

/** A city /api/out answers for: every city the app itself knows. */
export type OutCity = CityId;
export { outDayWindow };
export type { OutDay, OutQuery, OutResponse } from "@/lib/out/types";
export { MAX_OUT_EVENTS, OUT_DAYS } from "@/lib/out/types";

export type OutLiveProvider = Pick<EventsProvider, "name" | "isConfigured" | "fetchTonight">;

export type BuildOutResponseOpts = {
  now?: number;
  loadBaseline?: (city: OutCity) => WhatsOnRow[];
  liveProviders?: OutLiveProvider[];
  /**
   * The request-time venue match index. Null means the slim index could not
   * be read; a loader that THROWS reads the same way, so a broken pack never
   * turns a listings answer into a platform error.
   */
  loadVenueMatchIndex?: (city: OutCity) => Promise<OutVenueMatchIndex | null>;
  /**
   * How long the live lanes may hold up an answer the stored listings can give
   * alone. `standsAlone` is the caller's own display rule, asked of the events
   * the stored rows would serve. Absent means the answer waits for every lane.
   */
  liveDeadline?: { ms: number; standsAlone: (events: readonly WhatsOnRow[]) => boolean };
};

// The cron refreshes every map city into the durable store, and each city
// reads only its own rows. London also ships a bundled file as the fallback.
const BUNDLED_EVENT_FILES: Partial<Record<OutCity, unknown>> = {
  london: rawEventsLondon,
};

function isOutCity(value: string): value is OutCity {
  return parseCityId(value) !== null;
}

function isNamedDay(value: string): value is (typeof OUT_DAYS)[number] {
  return (OUT_DAYS as readonly string[]).includes(value);
}

function cityDisplayName(city: OutCity): string {
  return CITIES[city]?.displayName ?? city;
}

export function parseOutQuery(params: URLSearchParams, now = Date.now()): OutQuery | null {
  const cityRaw = (params.get("city") ?? "london").trim().toLowerCase();
  const dayRaw = (params.get("day") ?? "today").trim().toLowerCase();
  const day = isNamedDay(dayRaw) ? dayRaw : parseOutDate(dayRaw, now);
  if (!isOutCity(cityRaw) || !day) return null;
  const nearRaw = params.get("near");
  const near = nearRaw === null ? null : /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(nearRaw);
  const vibes = params.get("audience") === "vibes";
  if (nearRaw !== null && (!near || !(isOutDate(day) || (vibes && day === "today")))) return null;
  return { city: cityRaw, day, ...(vibes ? { audience: "vibes" as const } : {}),
    ...(near ? { near: { lat: Number(near[1]), lng: Number(near[2]) } } : {}) };
}

export function loadBundledOutEvents(city: OutCity): WhatsOnRow[] {
  const raw = BUNDLED_EVENT_FILES[city];
  if (raw === undefined) return [];
  return parseWhatsOnRows(raw, bundledGeneratedAt(raw));
}

export type ServedOutEvents = {
  rows: WhatsOnRow[];
  readStatus: "ready" | "degraded";
};

const NEAR_FIXTURE_PUBS = 12;
const OUT_LANES: readonly WhatsOnListingLane[] = [
  { kind: "event" },
  { kind: "music", sources: OUT_PROVIDER_SOURCES },
  { kind: "sport", sources: OUT_PROVIDER_SOURCES },
];

// A chosen night has no What's-On read beside it, so it carries every lane itself.
const OUT_NIGHT_LANES: readonly WhatsOnListingLane[] = [
  { kind: "event" },
  { kind: "music" },
  { kind: "sport" },
  { kind: "quiz" },
];

async function bundledNightRows(): Promise<WhatsOnRow[]> {
  const { loadBaselineWhatsOn } = await import("@/lib/whatsOnStore");
  return loadBaselineWhatsOn();
}

// The durable store keeps each listing under the city whose box holds it, and
// a read names its city, so a Bristol answer never carries London listings.
// London also has its bundled file as the fallback. A durable read that failed
// is reported rather than served as a quiet fallback that reads "ready".
export async function loadServedOutEvents(
  city: OutCity,
  now: number,
  wholeNight = false,
): Promise<ServedOutEvents> {
  const bundled = wholeNight && city === "london" ? await bundledNightRows() : loadBundledOutEvents(city);
  try {
    const { loadServedWhatsOnListingsWithFreshness } = await import(
      "@/lib/whatsOnListings.server"
    );
    const served = await loadServedWhatsOnListingsWithFreshness({
      bundled,
      now,
      city,
      lanes: wholeNight ? OUT_NIGHT_LANES : OUT_LANES,
    });
    return { rows: served.rows.filter((row) => !row.id.startsWith("sport-fixture-tsdb-")), readStatus: served.readStatus };
  } catch (error) {
    log("warn", "out.whats_on_store_fallback", {
      city,
      detail: error instanceof Error ? error.message : String(error),
    });
    return { rows: bundled, readStatus: "degraded" };
  }
}

// A row with no stated interval says only which window it was LISTED for, so it
// may answer that day and no other. Reading "tonight" as an answer to the
// Tomorrow chip is a wrong-day claim, and a row that cannot support the day
// asked for is dropped rather than shown under it.
const LISTED_WINDOW_DAY: Record<string, (typeof OUT_DAYS)[number]> = {
  tonight: "today",
  tomorrow_night: "tomorrow",
  this_weekend: "weekend",
};

function rowOverlapsWindow(
  row: WhatsOnRow,
  window: { startMs: number; endMs: number },
  day: OutDay,
  now: number,
): boolean {
  const stated = rowStatedInterval(row);
  if (stated) {
    if (!Number.isFinite(stated.startMs) || !Number.isFinite(stated.endMs)) return false;
    // With no stated end, a show belongs to the day it starts. Only tonight can have one still running.
    const endMs = day === "today" || row.endsAt || !row.startsAt ? stated.endMs : stated.startMs + 1;
    return stated.startMs < window.endMs && endMs > window.startMs;
  }
  if (!row.listedWindow) return false;
  const listed = LISTED_WINDOW_DAY[row.listedWindow];
  if (!isOutDate(day)) return listed === day;
  return listed !== undefined && listed !== "weekend" && outDates(now)[listed === "today" ? 0 : 1] === day;
}

/**
 * Fold the two lanes onto ONE row per provider listing.
 *
 * The bundled row was venue-matched by the refresh script and the request-time
 * row was not, so `dedupeRows` - which keys on `venueId ?? placeName` - reads a
 * single Ticketmaster event as two and /out shows it twice. The provider's own
 * id is the same on both, so it decides here first; a row with no sourceId is
 * left for the spine's own key.
 *
 * The freshest observation wins, but the venueId is INHERITED either way: the
 * bundled row was matched with an address and a postcode to confirm with, so
 * taking the live row whole would strip the stronger match. A live row that
 * has NO bundled twin is matched after the fold, at request time
 * (attachOutVenues), over the slim index.
 */
function foldBySourceId(rows: readonly WhatsOnRow[]): WhatsOnRow[] {
  const byKey = new Map<string, WhatsOnRow>();
  const noSourceId: WhatsOnRow[] = [];
  for (const row of rows) {
    const key = eventIdentityKey(row);
    if (!key) {
      noSourceId.push(row);
      continue;
    }
    const held = byKey.get(key);
    if (!held) {
      byKey.set(key, row);
      continue;
    }
    const winner = Date.parse(row.observedAt) >= Date.parse(held.observedAt) ? row : held;
    const winnerVenueId = canonicalOutVenueId(winner.venueId);
    const venueId =
      winnerVenueId ?? canonicalOutVenueId(held.venueId) ?? canonicalOutVenueId(row.venueId);
    byKey.set(key, venueId && winnerVenueId === null ? { ...winner, venueId } : winner);
  }
  return [...byKey.values(), ...noSourceId];
}

function nearestFirst(rows: readonly WhatsOnRow[], { lat, lng }: NonNullable<OutQuery["near"]>): WhatsOnRow[] {
  const away = new Map(rows.map((row) => [row, row.lat === undefined || row.lng === undefined
    ? Infinity : haversineKm([lng, lat], [row.lng, row.lat])]));
  return [...rows].sort((a, b) => (away.get(a)! - away.get(b)!) || 0);
}

/** The first rows of each kind. */
function firstOfEachKind(rows: readonly WhatsOnRow[], limit: number): WhatsOnRow[] {
  const counts = new Map<string, number>();
  return rows.filter((row) => {
    const count = (counts.get(row.kind) ?? 0) + 1;
    counts.set(row.kind, count);
    return count <= limit;
  });
}

function observedAtBySource(rows: readonly WhatsOnRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const key = row.source.label.toLowerCase();
    const current = out[key];
    if (!current || Date.parse(row.observedAt) > Date.parse(current)) {
      out[key] = row.observedAt;
    }
  }
  return out;
}

function unmatchedNoticeMetadata(rows: readonly WhatsOnRow[]): {
  places: string[];
  placeCount: number;
  sources: string[];
} {
  const places: string[] = [];
  const placeKeys = new Set<string>();
  const sources: string[] = [];
  const sourceKeys = new Set<string>();
  for (const row of rows) {
    if (canonicalOutVenueId(row.venueId) !== null) continue;
    const placeName = row.placeName.trim();
    const placeKey = placeName.toLocaleLowerCase().replace(/\s+/g, " ");
    if (placeName && !placeKeys.has(placeKey)) {
      placeKeys.add(placeKey);
      if (places.length < OUT_UNMATCHED_PLACES_SHOWN) places.push(placeName);
    }
    const sourceLabel = row.source.label.trim();
    const sourceKey = sourceLabel.toLocaleLowerCase();
    if (sourceLabel && !sourceKeys.has(sourceKey)) {
      sourceKeys.add(sourceKey);
      sources.push(sourceLabel);
    }
  }
  return { places, placeCount: placeKeys.size, sources };
}

/** The store owns what is on, so a show called off today also leaves every other list and its own page. */
async function takeDown(listingIds: string[], calledOffAt: number): Promise<void> {
  const { takeDownWhatsOnListings } = await import("@/lib/whatsOnListingStore");
  const done = await takeDownWhatsOnListings(listingIds, calledOffAt);
  log(done ? "info" : "warn", "out.taken_down", { count: listingIds.length, done });
}

/** The live answer, or null when the deadline passed first. A lapsed read runs on. */
async function withinLiveDeadline<T>(live: Promise<T>, remainingMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lapse = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, Math.max(0, remainingMs), null);
  });
  const answer = await Promise.race([live, lapse]).finally(() => clearTimeout(timer));
  if (answer === null) {
    try {
      // The platform can freeze the function once the page is sent. The read
      // must finish to fill the provider's memo for the next reader.
      after(live);
    } catch {
      /* No request scope to hang it on; the read above still runs. */
    }
  }
  return answer;
}

export async function buildOutResponse(
  query: OutQuery,
  opts: BuildOutResponseOpts = {},
): Promise<OutResponse> {
  const now = opts.now ?? Date.now();
  const city = query.city as OutCity;
  // Every lane from the store, with no live call: a chosen day, or Vibes tonight in another city or near a spot.
  // London's own Tonight has What's On and the live lane beside it.
  const wholeNight = isOutDate(query.day) ||
    (query.audience === "vibes" && query.day === "today" && (city !== "london" || query.near !== undefined));

  const liveProviders =
    city === "london" && !wholeNight ? (opts.liveProviders ?? [createTicketmasterProvider()]) : [];
  const loadVenueMatchIndex = opts.loadVenueMatchIndex ?? loadOutVenueMatchIndex;

  const readBaseline = async (): Promise<ServedOutEvents> => {
    try {
      if (opts.loadBaseline) return { rows: opts.loadBaseline(city), readStatus: "ready" };
      return await loadServedOutEvents(city, now, wholeNight);
    } catch {
      return { rows: [], readStatus: "degraded" };
    }
  };

  const window = outDayWindow(query.day, now);
  const { day } = query;

  // The stored listings and every live lane are asked AT ONCE. Each lane
  // carries its own request timeout, so a sequential walk spends them one after
  // another: two slow upstreams cost more than the function's whole budget and
  // the reader gets a platform error instead of the honest degraded body this
  // status design exists to produce.
  const startedAt = Date.now();
  const stored = readBaseline();
  const venueIndex = (async () => loadVenueMatchIndex(city as CityId))();
  // The match awaits this after the reads settle, and handles a failure there.
  venueIndex.catch(() => {});
  const live = Promise.all(
    liveProviders.map(
      async (provider): Promise<{ report: OutProviderReport; rows: WhatsOnRow[]; withdrawnIds?: string[]; at?: number }> => {
        if (!provider.isConfigured()) {
          return {
            report: { name: provider.name, configured: false, rows: 0, status: "not-configured" },
            rows: [],
          };
        }
        try {
          // The provider is asked for the window this answer will KEEP, so a
          // tomorrow or weekend request never spends an upstream call on rows
          // the filter below would discard.
          const answer = await provider.fetchTonight({ now, city, window });
          const { rows, withdrawnIds, at }: ProviderListings = Array.isArray(answer) ? { rows: answer, withdrawnIds: [] } : answer;
          return {
            report: { name: provider.name, configured: true, rows: rows.length, status: "ready" },
            rows,
            withdrawnIds,
            at,
          };
        } catch (err) {
          // The upstream message is a server-side diagnostic. The public body
          // says only that this lane is degraded.
          log("warn", "out.provider_failed", {
            provider: provider.name,
            city,
            day: query.day,
            error: err instanceof Error ? err.message : "provider failed",
          });
          return {
            report: { name: provider.name, configured: true, rows: 0, status: "degraded" },
            rows: [],
          };
        }
      },
    ),
  );

  let liveSettled = false;
  const markSettled = () => { liveSettled = true; };
  live.then(markSettled, markSettled);

  /** Every step from the fold to the events a reader is served. */
  const prepare = async (storedRows: readonly WhatsOnRow[], liveRows: readonly WhatsOnRow[]) => {
    const liveRowKeys = new Set(liveRows.map(dedupeKey));
    const folded = dedupeRows(foldBySourceId([...storedRows, ...liveRows]));
    const inWindow = filterNotPast(folded, now).filter((row) =>
      rowOverlapsWindow(row, window, day, now) &&
      (query.audience !== "vibes" || (day === "today" ? isVibesListingForTonight(row, now) : isVibesListing(row))),
    );

    // Match after the window filter and before the cap. An unlocated pub needs
    // the city index before we can admit its listing.
    let venueMatch: OutVenueMatchStatus = "ready";
    let matchError: string | undefined;
    let matchedAtRequest = 0;
    let placed = inWindow;
    let verifiedVenueIds: ReadonlySet<string> = new Set();
    try {
      const index = await venueIndex;
      if (index) {
        verifiedVenueIds = index.venueIds;
        ({ rows: placed, matchedAtRequest } = placeOutListings(inWindow, index, (row) => liveRowKeys.has(dedupeKey(row))));
      } else {
        venueMatch = "unavailable";
      }
    } catch (err) {
      venueMatch = "unavailable";
      matchError = err instanceof Error ? err.message : "venue index unreadable";
    }

    const locationUnverified = venueMatch === "unavailable" && placed.some((row) =>
      row.lat === undefined && row.lng === undefined &&
      canonicalOutVenueId(row.venueId) !== null &&
      !eventIsInCity(row, city, verifiedVenueIds),
    );
    const matchedRows = placed.filter((row) => eventIsInCity(row, city, verifiedVenueIds));
    const listed = wholeNight && query.audience === "vibes" ? filterTonightPubSurfaceRows(matchedRows, now) : matchedRows;
    const byStart = (rows: readonly WhatsOnRow[]) => [...rows].sort(
      (left, right) =>
        compareListingStartState(left, right, now) ||
        (left.startsAt ?? left.startsDate ?? "").localeCompare(
          right.startsAt ?? right.startsDate ?? "",
        ) || left.id.localeCompare(right.id),
    );
    // The point is rough, so the page picks its few pubs for a match from a dozen near ones.
    const shown = query.near ? limitFixturePubs(nearestFirst(listed, query.near), true, NEAR_FIXTURE_PUBS)
      : byStart(wholeNight ? limitFixturePubs(listed) : listed);
    const kept = firstOfEachKind(shown, wholeNight ? MAX_OUT_NIGHT_EVENTS : MAX_OUT_EVENTS);
    const events = byStart(kept).map(fillEventArea);
    return {
      folded: folded.length,
      inWindow: inWindow.length,
      geographyExcluded: placed.length - matchedRows.length,
      matchedAtRequest,
      unmatched: matchedRows.filter((row) => canonicalOutVenueId(row.venueId) === null).length,
      venueMatch,
      matchError,
      locationUnverified,
      matchedRows,
      events,
      more: kept.length < shown.length,
    };
  };

  const served = await stored;
  const deadline = opts.liveDeadline;
  const alone =
    deadline && !liveSettled && served.readStatus === "ready" ? await prepare(served.rows, []) : null;
  const answered =
    deadline && alone && deadline.standsAlone(alone.events)
      ? await withinLiveDeadline(live, startedAt + deadline.ms - Date.now())
      : await live;
  // A lane nobody waited for has not failed, so it is not reported at all.
  const settled = answered ?? [];

  // A show called off and then put back on has a newer stored row, and that row stands.
  const withdrawn: WhatsOnRow[] = [];
  const withdrawnIds: string[] = [];
  for (const { report, withdrawnIds: ids = [], at = now } of settled) {
    const own = served.rows.filter((row) => row.sourceId && ids.includes(row.sourceId) && row.source.label.toLowerCase() === report.name);
    const older = own.filter((row) => Date.parse(row.observedAt) <= at);
    withdrawn.push(...older);
    withdrawnIds.push(...ids.filter((id) => !own.some((row) => row.sourceId === id && !older.includes(row))));
    if (older.length > 0 && !opts.loadBaseline) await takeDown(older.map((row) => row.id), at);
  }
  const baseline = served.rows.filter((row) => !withdrawn.includes(row));
  const reports: OutProviderReport[] = settled.map((entry) => entry.report);
  const liveRows: WhatsOnRow[] = settled.flatMap((entry) => entry.rows);
  let status: OutStatus = "ready";
  let reason: string | undefined;
  if (served.readStatus === "degraded" || reports.some((report) => report.status === "degraded")) {
    status = "degraded";
    reason = "Couldn't check some events.";
  }

  // With nothing live to add or take away, the stored answer is already the whole answer.
  const answer = alone && liveRows.length === 0 && withdrawn.length === 0 ? alone : await prepare(baseline, liveRows);
  const { venueMatch, matchedRows, unmatched, events } = answer;
  if (answer.matchError !== undefined) {
    log("warn", "out.venue_match_unavailable", { city, day: query.day, error: answer.matchError });
  }
  if (answer.locationUnverified) {
    status = "degraded";
    const locationReason = `Some events are hidden. We couldn't check they are in ${cityDisplayName(city)}. Try again.`;
    reason = reason ? `${reason} ${locationReason}` : locationReason;
  }
  const unmatchedMetadata = unmatchedNoticeMetadata(matchedRows);

  reports.sort((left, right) => left.name.localeCompare(right.name));

  // The supply counts at every point a row can be lost, so an empty Out can be
  // read back to its cause - provider, window, or venue match - from the log
  // rather than guessed at from the page.
  log("info", "out.supply", {
    city,
    day: query.day,
    baselineRows: baseline.length,
    liveRows: liveRows.length,
    providers: answered
      ? reports.map((report) => `${report.name}:${report.status}:${report.rows}`)
      : liveProviders.map((provider) => `${provider.name}:not-waited:0`),
    folded: answer.folded,
    inWindow: answer.inWindow,
    geographyExcluded: answer.geographyExcluded,
    served: events.length,
    matchedAtRequest: answer.matchedAtRequest,
    matched: matchedRows.length - unmatched,
    unmatched,
    venueMatch,
  });

  // Every live lane held shut - no key, or a licence fence - means nothing was
  // asked, and an unasked question may not read as a quiet city. It only
  // reaches the reader as `not-configured` when the answer is EMPTY: with
  // bundled rows on screen the listings plainly ARE on, and saying otherwise
  // over visible cards contradicts them.
  const askedNothing =
    reports.length > 0 && reports.every((report) => report.status === "not-configured");
  if (status === "ready" && askedNothing && events.length === 0) status = "not-configured";

  const body: OutResponse = {
    status,
    listingsStatus: status,
    events,
    ...(answer.more && { more: true as const }),
    ...(withdrawnIds.length > 0 && { withdrawn: withdrawnIds }),
    openPlans: [],
    attribution: outSourceAttribution(events),
    observedAt: observedAtBySource(events),
    providers: reports,
    unmatchedCount: unmatched,
    unmatchedPlaces: unmatchedMetadata.places,
    unmatchedPlaceCount: unmatchedMetadata.placeCount,
    unmatchedSources: unmatchedMetadata.sources,
    venueMatch,
  };
  if (reason) {
    body.reason = reason;
    body.listingsReason = reason;
  }
  return body;
}
