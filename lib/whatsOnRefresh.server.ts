import "server-only";

// What's-On refresh for the Vercel cron. Ticketmaster (every map city,
// lib/events/ticketmasterUk.server.ts), Skiddle (London) and Luma (the UK
// places Luma lists, lib/events/luma.server.ts) are asked for the Out window
// (today through the later of tomorrow and this weekend). Expired rows are
// dropped, and each row is stored under the city whose box holds it.
//
// A provider that is not configured, or that throws, does not wipe its prior
// rows. Each provider that answers replaces its own future rows.
//
// The quiz lane reads Question One, so it asks lib/harvest/sourcePolicy.ts
// first, through the same door the CLI uses (scripts/lib/permittedHarvestFetch.mjs).
// The `questionone-quiz-venues` row was allowed on 28 Oct 2026. If the row is
// missing or refused, the lane fetches nothing: the kind is reported as
// refused, its stored rows stand, and the run is not failed for it, because a
// refusal is a decision rather than an outage.

import { londonWallParts, londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { cityForPoint } from "@/lib/cityBounds.mjs";
import type { CityId } from "@/lib/cities";
import { createLumaRefreshProvider, LumaRefreshError } from "@/lib/events/luma.server";
import { createSkiddleProvider } from "@/lib/events/skiddle";
import { createTicketmasterUkRefreshProvider } from "@/lib/events/ticketmasterUk.server";
import { outDayWindow, type OutLiveProvider } from "@/lib/out/loadOut";
import { attachOutVenues, type OutVenueMatchIndex } from "@/lib/out/venueMatch";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import { canonicalOutVenueId } from "@/lib/out/venueId";
import {
  dedupeRows,
  filterNotPast,
  isWhatsOnKind,
  type WhatsOnKind,
  type WhatsOnRow,
} from "@/lib/whatsOn";
import { isServableWhatsOnRow } from "@/lib/whatsOnListings";
import {
  whatsOnListingStore,
  type WhatsOnListingStore,
  whatsOnRowCity,
} from "@/lib/whatsOnListingStore";
import {
  buildMusicResidencyRows,
  MUSIC_RESIDENCIES,
} from "../scripts/whatson/musicRefresh.mjs";
import { dedupeFixtures, fetchLiveSportFixtures, SPORT_FIXTURE_HORIZON_MS } from "@/lib/sport/liveFixtures";
import { fetchOpenFootballFixtures } from "@/lib/sport/openFootballFixtures";
import { buildSportFixtureRows } from "../scripts/whatson/sportFixtures.mjs";
import { buildQuestionOneRows, isGreaterLondonLatLng } from "../scripts/whatson/quizParsers.mjs";
import {
  QUESTION_ONE_SOURCE_ID,
  readQuestionOneDirectory,
} from "../scripts/whatson/questionOneDirectory.mjs";
import { loadCanonicalVenueIndex } from "../scripts/whatson/loadCanonicalVenueIndex.mjs";
import {
  createPermittedFetch,
  HarvestRefusal,
  permittedHarvestSource,
} from "../scripts/lib/permittedHarvestFetch.mjs";
import rawSportAttributes from "../public/data/whats_on/sport_attributes.json";

type OfficialWhatsOnProviderReport = {
  name: string;
  configured: boolean;
  rows: number;
  fetched?: number;
  dateValid?: number;
  cityValid?: number;
  /** Kept rows per city, so a run reads back where its listings landed. */
  cities?: Record<string, number>;
  matchStatus?: "not-run" | "ready" | "unavailable";
  matched?: number;
  unmatched?: number;
  error?: string;
};

export type OfficialWhatsOnRefreshResult = {
  ok: boolean;
  mode: "providers" | "no-providers";
  written: number;
  observedAt: string | null;
  providers: OfficialWhatsOnProviderReport[];
};

type RefreshWindow = { startMs: number; endMs: number };

/**
 * One listings source the cron refreshes. A provider with `fetchRefresh`
 * answers for every city it covers in one call. One with only `fetchTonight`
 * is the request-time London lane, asked for London.
 */
export type WhatsOnRefreshProvider = {
  name: string;
  isConfigured(): boolean;
  fetchTonight?: OutLiveProvider["fetchTonight"];
  fetchRefresh?: (ctx: { now: number; window: RefreshWindow }) => Promise<WhatsOnRow[] | { rows: WhatsOnRow[]; privateIds: string[] }>;
};

export type RefreshOfficialWhatsOnListingsOpts = {
  now?: number;
  store?: WhatsOnListingStore;
  providers?: WhatsOnRefreshProvider[];
  loadVenueMatchIndex?: (city: CityId) => Promise<OutVenueMatchIndex | null>;
};

type WhatsOnKindRefreshReport = {
  name: string;
  kind: WhatsOnKind;
  rows: number;
  error?: string;
  /** The source-policy refusal that kept this kind from fetching anything. */
  refused?: string;
};

export type RefreshWhatsOnListingsOpts = RefreshOfficialWhatsOnListingsOpts & {
  refreshers?: Partial<Record<WhatsOnKind, () => Promise<WhatsOnRow[]>>>;
};

function providerKey(name: string): string {
  return name.trim().toLocaleLowerCase("en-GB");
}

/**
 * The city a refreshed row belongs to, or null when it belongs to none. A
 * London row must also sit inside Greater London, because every London reader
 * treats a durable row as a London row.
 */
function refreshRowCity(row: WhatsOnRow, londonOnlyLane: boolean): CityId | "uk" | null {
  if (typeof row.lat !== "number" || typeof row.lng !== "number") {
    return londonOnlyLane ? "london" : null;
  }
  const city = cityForPoint(row.lat, row.lng) as CityId | null;
  if (city === "london" && !isGreaterLondonLatLng(row.lat, row.lng)) return londonOnlyLane ? null : "uk";
  if (londonOnlyLane && city !== "london") return null;
  return city ?? "uk";
}

type OfficialProviderRefreshEntry = {
  report: OfficialWhatsOnProviderReport;
  rows: WhatsOnRow[];
  cityOf: Map<WhatsOnRow, CityId | "uk">;
  privateIds?: string[];
};

function refreshed(entry: OfficialProviderRefreshEntry): boolean {
  return entry.report.configured && entry.report.error === undefined;
}

function reportVenueMatches(
  entry: OfficialProviderRefreshEntry,
  status: "ready" | "unavailable",
  rows: WhatsOnRow[],
): OfficialWhatsOnProviderReport {
  const matched = rows.filter((row) => canonicalOutVenueId(row.venueId) !== null).length;
  return {
    ...entry.report,
    matchStatus: status,
    matched,
    unmatched: entry.rows.length - matched,
  };
}

/**
 * Match every refreshed row to a pub in its own city. A city whose index
 * cannot be read fails the whole match: writing its rows unmatched would
 * erase the pub links the stored rows already carry.
 */
async function matchProviderRowsForStore(
  entries: OfficialProviderRefreshEntry[],
  loadVenueMatchIndex: (city: CityId) => Promise<OutVenueMatchIndex | null>,
): Promise<{ unavailable: Set<CityId>; entries: OfficialProviderRefreshEntry[] }> {
  const cities = new Set<CityId>();
  for (const entry of entries) {
    if (!refreshed(entry)) continue;
    for (const row of entry.rows) {
      const city = entry.cityOf.get(row);
      if (city && city !== "uk") cities.add(city);
    }
  }

  const indexes = new Map<CityId, OutVenueMatchIndex>();
  const unavailable = new Set<CityId>();
  for (const city of cities) {
    let index: OutVenueMatchIndex | null;
    try {
      index = await loadVenueMatchIndex(city);
    } catch {
      index = null;
    }
    if (!index || (index.exactByKey.size === 0 && index.byNormalizedName.size === 0)) {
      unavailable.add(city);
      continue;
    }
    indexes.set(city, index);
  }

  return {
    unavailable,
    entries: entries.map((entry) => {
      if (!refreshed(entry)) return entry;
      const cityOf = new Map<WhatsOnRow, CityId | "uk">();
      const rows = entry.rows.filter((row) => {
        const city = entry.cityOf.get(row);
        return !city || city === "uk" || !unavailable.has(city);
      }).map((row) => {
        const city = entry.cityOf.get(row) ?? "london";
        const index = city === "uk" ? undefined : indexes.get(city);
        const matched = (index ? attachOutVenues([row], index).rows[0] : undefined) ?? row;
        cityOf.set(matched, city);
        return matched;
      });
      return { rows, cityOf, privateIds: entry.privateIds, report: reportVenueMatches(entry, entry.rows.some((row) => {
        const city = entry.cityOf.get(row);
        return city !== undefined && city !== "uk" && unavailable.has(city);
      }) ? "unavailable" : "ready", rows) };
    }),
  };
}

function officialRefreshWindow(now: number): RefreshWindow {
  const today = outDayWindow("today", now);
  const tomorrow = outDayWindow("tomorrow", now);
  const weekend = outDayWindow("weekend", now);
  return {
    startMs: today.startMs,
    endMs: Math.max(tomorrow.endMs, weekend.endMs),
  };
}

function defaultProviders(): WhatsOnRefreshProvider[] {
  return [
    createTicketmasterUkRefreshProvider(),
    createSkiddleProvider(),
    createLumaRefreshProvider(),
  ];
}

function emptyReport(name: string, configured: boolean, error?: string): OfficialWhatsOnProviderReport {
  return {
    name,
    configured,
    rows: 0,
    fetched: 0,
    dateValid: 0,
    cityValid: 0,
    cities: {},
    matchStatus: "not-run",
    matched: 0,
    unmatched: 0,
    ...(error === undefined ? {} : { error }),
  };
}

async function refreshProvider(
  provider: WhatsOnRefreshProvider,
  now: number,
  window: RefreshWindow,
): Promise<OfficialProviderRefreshEntry> {
  if (!provider.isConfigured()) {
    return { report: emptyReport(provider.name, false), rows: [], cityOf: new Map() };
  }
  try {
    const londonOnlyLane = !provider.fetchRefresh;
    let raw: WhatsOnRow[];
    let privateIds: string[] | undefined;
    if (provider.fetchRefresh) {
      const result = await provider.fetchRefresh({ now, window });
      raw = Array.isArray(result) ? result : result.rows;
      privateIds = Array.isArray(result) ? undefined : result.privateIds;
    }
    else if (provider.fetchTonight) {
      raw = await provider.fetchTonight({ now, city: "london", window, cache: "bypass" });
    } else raw = [];
    const dateValid = filterNotPast(raw, now);
    const cityOf = new Map<WhatsOnRow, CityId | "uk">();
    for (const row of dateValid) {
      const city = refreshRowCity(row, londonOnlyLane);
      if (city) cityOf.set(row, city);
    }
    const cityValid = dateValid.filter((row) => cityOf.has(row));
    const kept = cityValid.filter(isServableWhatsOnRow);
    const cities: Record<string, number> = {};
    for (const row of kept) {
      const city = cityOf.get(row) ?? "london";
      cities[city] = (cities[city] ?? 0) + 1;
    }
    return {
      report: {
        name: provider.name,
        configured: true,
        rows: kept.length,
        fetched: raw.length,
        dateValid: dateValid.length,
        cityValid: cityValid.length,
        cities,
        matchStatus: "not-run",
        matched: 0,
        unmatched: kept.length,
      },
      rows: kept,
      cityOf,
      privateIds,
    };
  } catch (err) {
    return {
      report: emptyReport(provider.name, true, err instanceof Error ? err.message : String(err)),
      rows: [],
      cityOf: new Map(),
      privateIds: err instanceof LumaRefreshError ? err.privateIds : undefined,
    };
  }
}

/**
 * Each provider that answered replaces its own rows. A provider that is not
 * configured, or that failed, keeps its stored rows, so one source that is
 * down cannot erase another. Rows from sources that are not providers (a
 * residency, a fixture) stay too: the kind refreshers own those.
 */
export async function refreshOfficialWhatsOnListings(
  opts: RefreshOfficialWhatsOnListingsOpts = {},
): Promise<OfficialWhatsOnRefreshResult> {
  const now = opts.now ?? Date.now();
  const store = opts.store ?? whatsOnListingStore();
  const providers = opts.providers ?? defaultProviders();
  const window = officialRefreshWindow(now);
  const today = londonWallParts(new Date(now));
  const afterHorizon = new Date(Date.UTC(today.year, today.month - 1, today.day + 15));
  const ticketmasterWindow = {
    startMs: londonWallTimeToUtcMs(today.year, today.month, today.day, 0),
    endMs: londonWallTimeToUtcMs(afterHorizon.getUTCFullYear(), afterHorizon.getUTCMonth() + 1, afterHorizon.getUTCDate(), 0) - 1000,
  };

  const settled = await Promise.all(
    providers.map((provider) => refreshProvider(provider, now, providerKey(provider.name) === "ticketmaster" ? ticketmasterWindow : window)),
  );
  let reports = settled.map((entry) => entry.report);
  const failed = (): OfficialWhatsOnRefreshResult => ({
    ok: false,
    mode: "providers",
    written: 0,
    observedAt: null,
    providers: reports,
  });

  if (!reports.some((report) => report.configured)) {
    return { ok: false, mode: "no-providers", written: 0, observedAt: null, providers: reports };
  }
  if (!settled.some((entry) => refreshed(entry) || (providerKey(entry.report.name) === "luma" && entry.privateIds?.length))) return failed();

  const providerMatch = await matchProviderRowsForStore(
    settled,
    opts.loadVenueMatchIndex ?? ((city) => loadOutVenueMatchIndex(city)),
  );
  reports = providerMatch.entries.map((entry) => entry.report);

  const previous = await store.readAll({ city: "all" });
  if (previous.failed) return failed();

  const refreshedKeys = new Set(
    providerMatch.entries.filter(refreshed).map((entry) => providerKey(entry.report.name)),
  );
  const grouped = new Map<WhatsOnKind, WhatsOnRow[]>();
  const add = (row: WhatsOnRow) => {
    if (!isWhatsOnKind(row.kind) || !isServableWhatsOnRow(row)) return;
    const current = grouped.get(row.kind) ?? [];
    current.push(row);
    grouped.set(row.kind, current);
  };
  for (const entry of providerMatch.entries) {
    if (refreshed(entry)) entry.rows.forEach(add);
  }
  const incomingKinds = new Map([...grouped.values()].flat().map((row) => [row.id, row.kind]));
  const movedByKind = new Map<WhatsOnKind, Set<string>>();
  for (const row of previous.rows) {
    const nextKind = incomingKinds.get(row.id);
    if (nextKind && nextKind !== row.kind && isWhatsOnKind(row.kind)) {
      const ids = movedByKind.get(row.kind) ?? new Set<string>();
      ids.add(row.id);
      movedByKind.set(row.kind, ids);
    }
  }
  const replacedKinds = new Set<WhatsOnKind>(grouped.keys());
  const privateLumaIds = new Set(providerMatch.entries.filter((entry) => providerKey(entry.report.name) === "luma").flatMap((entry) => entry.privateIds ?? []));
  for (const row of previous.rows) {
    if (movedByKind.get(row.kind)?.has(row.id)) {
      replacedKinds.add(row.kind);
      continue;
    }
    const source = providerKey(row.source.label);
    const start = row.startsAt ? Date.parse(row.startsAt) : NaN;
    const inTicketmasterWindow = source !== "ticketmaster" || (start >= ticketmasterWindow.startMs && start <= ticketmasterWindow.endMs);
    const privateLuma = source === "luma" && row.sourceId !== undefined && privateLumaIds.has(row.sourceId);
    if (privateLuma || (refreshedKeys.has(source) && source !== "luma" && inTicketmasterWindow && !providerMatch.unavailable.has(whatsOnRowCity(row) as CityId))) {
      if (isWhatsOnKind(row.kind)) replacedKinds.add(row.kind);
    } else add(row);
  }
  for (const kind of replacedKinds) if (!grouped.has(kind)) grouped.set(kind, []);
  if (!grouped.has("event") && providerMatch.entries.every((entry) => entry.rows.length === 0)) {
    grouped.set("event", []);
  }
  // A kind no refreshed provider touched is left as it was.
  for (const kind of [...grouped.keys()]) if (!replacedKinds.has(kind) && kind !== "event") grouped.delete(kind);

  const generatedAt = new Date(now).toISOString();
  const ok = providerMatch.unavailable.size === 0 && reports.every((report) => report.error === undefined);
  let written = 0;
  for (const [kind, ids] of movedByKind) {
    try {
      const outcome = await store.replaceKind(kind, previous.rows.filter((row) => row.kind === kind && !ids.has(row.id)), generatedAt);
      if (outcome.failed) return failed();
    } catch {
      return failed();
    }
  }
  for (const [kind, kindRows] of grouped) {
    let outcome: Awaited<ReturnType<WhatsOnListingStore["replaceKind"]>>;
    try {
      outcome = await store.replaceKind(kind, dedupeRows(filterNotPast(kindRows, now)), generatedAt);
    } catch {
      outcome = { written: 0, failed: true };
    }
    if (outcome.failed) {
      return {
        ok: false,
        mode: "providers",
        written,
        observedAt: written > 0 ? generatedAt : null,
        providers: reports,
      };
    }
    written += outcome.written;
  }

  return {
    ok,
    mode: "providers",
    written,
    observedAt: ok || written > 0 ? generatedAt : null,
    providers: reports,
  };
}

// The same row scripts/whatson/quizRefresh.mjs reads under.
export { QUESTION_ONE_SOURCE_ID };

export type QuizRefreshNetwork = {
  fetchImpl?: typeof fetch;
  robots?: (url: string) => Promise<{ allowed: boolean; evidence: string }>;
};

/**
 * Question One's venue directory, read only under an allowed source-policy row.
 * Throws HarvestRefusal before any request when the row is missing or refused,
 * and for any page robots.txt refuses or that sits off the row's own host.
 *
 * The whole directory, or nothing: the walk reads every page the directory
 * states and throws rather than return part of it (scripts/whatson/
 * questionOneDirectory.mjs). Each record carries its postcode and map point,
 * which is what lets a row name the pub Tonight lists it under.
 */
export async function refreshQuestionOneQuiz(
  now: number,
  network: QuizRefreshNetwork = {},
): Promise<WhatsOnRow[]> {
  const permission = permittedHarvestSource(QUESTION_ONE_SOURCE_ID);
  if (!permission.allowed) throw new HarvestRefusal(permission.message);
  const permittedFetch = createPermittedFetch({ source: permission.source, ...network });

  const observedAt = new Date(now).toISOString();
  // The walk starts at the ROW's url, never at a constant of this module.
  const { cards, detailsByUrl } = await readQuestionOneDirectory({
    sourceUrl: permission.source.url,
    permittedFetch,
    init: () => ({
      headers: { "user-agent": "PubmaxxingBot/0.1 (+https://pubmaxxing.com)" },
      signal: AbortSignal.timeout(8_000),
    }),
  });

  const venueIndex = loadCanonicalVenueIndex();
  return buildQuestionOneRows({ cards, detailsByUrl, observedAt, venueIndex }).rows as WhatsOnRow[];
}

function defaultKindRefreshers(now: number): Record<WhatsOnKind, () => Promise<WhatsOnRow[]>> {
  const observedAt = new Date(now).toISOString();
  const venueIndex = loadCanonicalVenueIndex();
  const attributes = Array.isArray(rawSportAttributes.rows) ? rawSportAttributes.rows : [];

  return {
    event: async () => [],
    quiz: () => refreshQuestionOneQuiz(now),
    // No deal source is read here, so the refresh clears the kind. Deals come
    // back only from a fresh, permitted harvest.
    deal: async () => [],
    music: async () =>
      buildMusicResidencyRows({
        residencies: MUSIC_RESIDENCIES,
        observedAt,
        venueIndex,
      }) as WhatsOnRow[],
    sport: async () => {
      const options = {
        now,
        endMs: now + SPORT_FIXTURE_HORIZON_MS,
      };
      const lanes = await Promise.allSettled([
        fetchLiveSportFixtures(options),
        fetchOpenFootballFixtures(options),
      ]);
      const fixtures = dedupeFixtures(lanes.flatMap((lane) => lane.status === "fulfilled" ? lane.value : []));
      if (fixtures.length === 0 && lanes.some((lane) => lane.status === "rejected")) throw new Error("Sport fixtures unavailable");
      return buildSportFixtureRows({
        attributeRows: attributes,
        fixtures,
        observedAt,
        venueIndex,
      }) as WhatsOnRow[];
    },
  };
}

/** The kinds a listings provider writes besides "event" (TICKETMASTER_SEGMENT_KIND). */
const PROVIDER_LISTED_KINDS: ReadonlySet<WhatsOnKind> = new Set(["music", "sport"]);

export type AllWhatsOnRefreshResult = OfficialWhatsOnRefreshResult & {
  kinds: WhatsOnKindRefreshReport[];
};

export async function refreshWhatsOnListings(
  opts: RefreshWhatsOnListingsOpts = {},
): Promise<AllWhatsOnRefreshResult> {
  const now = opts.now ?? Date.now();
  const store = opts.store ?? whatsOnListingStore();
  const providers = opts.providers ?? defaultProviders();
  const official = await refreshOfficialWhatsOnListings({
    now,
    store,
    providers,
    loadVenueMatchIndex: opts.loadVenueMatchIndex,
  });
  const defaults = defaultKindRefreshers(now);
  const refreshers = { ...defaults, ...(opts.refreshers ?? {}) };
  const kinds: WhatsOnKindRefreshReport[] = [];

  // Providers also list music and sport. Those rows were written by the lane
  // above, so a kind refresh keeps them beside its own rows.
  const providerKeys = new Set(providers.map((provider) => providerKey(provider.name)));

  for (const kind of ["quiz", "deal", "music", "sport"] as const) {
    try {
      const rows = (await refreshers[kind]()).filter(
        (row) => row.kind === kind && isServableWhatsOnRow(row),
      );
      const stored = PROVIDER_LISTED_KINDS.has(kind)
        ? await store.readAll({ kind, city: "all" })
        : { rows: [] as WhatsOnRow[] };
      if ("failed" in stored && stored.failed) {
        throw new Error(`${kind}: stored provider rows could not be read`);
      }
      const providerRows = stored.rows.filter(
        (row) =>
          row.kind === kind &&
          providerKeys.has(providerKey(row.source.label)) &&
          isServableWhatsOnRow(row),
      );
      const outcome = await store.replaceKind(
        kind,
        dedupeRows(filterNotPast([...providerRows, ...rows], now)),
        new Date(now).toISOString(),
      );
      if (outcome.failed) throw new Error(`${kind} durable write failed`);
      kinds.push({ name: kind, kind, rows: outcome.written });
    } catch (err) {
      if (err instanceof HarvestRefusal) {
        console.warn(`[whats-on] ${kind}: ${err.message}`);
        kinds.push({ name: kind, kind, rows: 0, refused: err.message });
        continue;
      }
      kinds.push({
        name: kind,
        kind,
        rows: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const staticFailure = kinds.some((report) => report.error !== undefined);
  const officialUnavailable = official.mode === "no-providers";
  const ok = !staticFailure && (official.ok || officialUnavailable);
  const successfulWrites = kinds.reduce((sum, report) => sum + report.rows, 0);
  return {
    ok,
    mode: ok ? "providers" : official.mode,
    written: official.written + successfulWrites,
    observedAt: ok ? new Date(now).toISOString() : null,
    providers: official.providers,
    kinds,
  };
}
