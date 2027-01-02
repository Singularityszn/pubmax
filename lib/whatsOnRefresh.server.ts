import "server-only";

// What's-On refresh for the Vercel cron. Ticketmaster (every map city,
// lib/events/ticketmasterUk.server.ts) and Luma (the UK places Luma lists,
// lib/events/luma.server.ts) are asked for today and the next 14 days. Weekly
// nights and fixtures reach NIGHTS_AHEAD_MS. Expired rows are dropped, and
// each row is stored under the city whose box holds it.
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
import type { CityId } from "@/lib/cities";
import { createLumaRefreshProvider } from "@/lib/events/luma.server";
import { RefreshReadError } from "@/lib/events/provider";
import { createTicketmasterUkRefreshProvider } from "@/lib/events/ticketmasterUk.server";
import type { OutLiveProvider } from "@/lib/out/loadOut";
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
import {
  whatsOnListingStore,
  type WhatsOnListingStore,
  whatsOnRowCity,
} from "@/lib/whatsOnListingStore";
import {
  buildMusicResidencyRows,
  MUSIC_RESIDENCIES,
} from "../scripts/whatson/musicRefresh.mjs";
import { dedupeFixtures, fetchLiveSportFixtures, fixtureLeague, NIGHTS_AHEAD_MS } from "@/lib/sport/liveFixtures";
import { fetchOpenFootballFixtures } from "@/lib/sport/openFootballFixtures";
import { buildSportFixtureRows } from "../scripts/whatson/sportFixtures.mjs";
import { buildQuestionOneRows, DAY_NAMES, nextWeeklyOccurrence } from "../scripts/whatson/quizParsers.mjs";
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
type WhatsOnRefreshProvider = {
  name: string;
  isConfigured(): boolean;
  fetchTonight?: OutLiveProvider["fetchTonight"];
  fetchRefresh?: (ctx: { now: number; window: RefreshWindow }) => Promise<WhatsOnRow[] | { rows: WhatsOnRow[]; withdrawnIds?: string[]; unreadIds?: string[] }>;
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

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function providerKey(name: string): string {
  return name.trim().toLocaleLowerCase("en-GB");
}

/**
 * The city a refreshed row belongs to, or null when it belongs to none. A
 * London row must also sit inside Greater London, because every London reader
 * treats a durable row as a London row.
 */
function refreshRowCity(row: WhatsOnRow, londonOnlyLane: boolean): CityId | "uk" | null {
  const hasPoint = typeof row.lat === "number" && typeof row.lng === "number";
  if (!hasPoint && !londonOnlyLane) return null;
  const city = whatsOnRowCity(row) as CityId | "uk";
  return londonOnlyLane && city !== "london" ? null : city;
}

type OfficialProviderRefreshEntry = {
  report: OfficialWhatsOnProviderReport;
  rows: WhatsOnRow[];
  cityOf: Map<WhatsOnRow, CityId | "uk">;
  /** Listings the source says are off or private. They come down even when the rest of the read failed. */
  withdrawnIds?: string[];
  /** Listings the source named but we could not read. Their stored rows stand. */
  unreadIds?: string[];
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
      return { rows, cityOf, withdrawnIds: entry.withdrawnIds, unreadIds: entry.unreadIds, report: reportVenueMatches(entry, entry.rows.some((row) => {
        const city = entry.cityOf.get(row);
        return city !== undefined && city !== "uk" && unavailable.has(city);
      }) ? "unavailable" : "ready", rows) };
    }),
  };
}

function officialRefreshWindow(now: number): RefreshWindow {
  const today = londonWallParts(new Date(now));
  const afterHorizon = new Date(Date.UTC(today.year, today.month - 1, today.day + 15));
  return {
    startMs: londonWallTimeToUtcMs(today.year, today.month, today.day, 0),
    endMs: londonWallTimeToUtcMs(afterHorizon.getUTCFullYear(), afterHorizon.getUTCMonth() + 1, afterHorizon.getUTCDate(), 0) - 1000,
  };
}

function defaultProviders(): WhatsOnRefreshProvider[] {
  return [
    createTicketmasterUkRefreshProvider(),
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
    let withdrawnIds: string[] | undefined;
    let unreadIds: string[] | undefined;
    if (provider.fetchRefresh) {
      const result = await provider.fetchRefresh({ now, window });
      raw = Array.isArray(result) ? result : result.rows;
      withdrawnIds = Array.isArray(result) ? undefined : result.withdrawnIds;
      unreadIds = Array.isArray(result) ? undefined : result.unreadIds;
      if (unreadIds?.length) console.warn(`[whats-on] ${provider.name}: ${unreadIds.length} listings unreadable, old rows kept`);
    }
    else if (provider.fetchTonight) {
      const result = await provider.fetchTonight({ now, city: "london", window, cache: "bypass" });
      raw = Array.isArray(result) ? result : result.rows;
      withdrawnIds = Array.isArray(result) ? undefined : result.withdrawnIds;
    } else raw = [];
    const dateValid = filterNotPast(raw, now);
    const cityOf = new Map<WhatsOnRow, CityId | "uk">();
    for (const row of dateValid) {
      const city = refreshRowCity(row, londonOnlyLane);
      if (city) cityOf.set(row, city);
    }
    const cityValid = dateValid.filter((row) => cityOf.has(row));
    const cities: Record<string, number> = {};
    for (const row of cityValid) {
      const city = cityOf.get(row) ?? "london";
      cities[city] = (cities[city] ?? 0) + 1;
    }
    return {
      report: {
        name: provider.name,
        configured: true,
        rows: cityValid.length,
        fetched: raw.length,
        dateValid: dateValid.length,
        cityValid: cityValid.length,
        cities,
        matchStatus: "not-run",
        matched: 0,
        unmatched: cityValid.length,
      },
      rows: cityValid,
      cityOf,
      withdrawnIds,
      unreadIds,
    };
  } catch (err) {
    return {
      report: emptyReport(provider.name, true, err instanceof Error ? err.message : String(err)),
      rows: [],
      cityOf: new Map(),
      withdrawnIds: err instanceof RefreshReadError ? err.withdrawnIds : undefined,
    };
  }
}

/** Writes the event kind first and tries every kind, so one failed write cannot block private-row removals. */
async function replaceGroupedKinds(
  store: WhatsOnListingStore,
  grouped: Map<WhatsOnKind, WhatsOnRow[]>,
  now: number,
  generatedAt: string,
): Promise<{ written: number; failed: boolean }> {
  const kinds = [...grouped.keys()].sort((a, b) => Number(b === "event") - Number(a === "event"));
  let written = 0;
  let failed = false;
  for (const kind of kinds) {
    try {
      const outcome = await store.replaceKind(kind, dedupeRows(filterNotPast(grouped.get(kind) ?? [], now)), generatedAt);
      if (outcome.failed) failed = true;
      else written += outcome.written;
    } catch {
      failed = true;
    }
  }
  return { written, failed };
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
  const settled = await Promise.all(providers.map((provider) => refreshProvider(provider, now, window)));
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
  if (!settled.some((entry) => refreshed(entry) || entry.withdrawnIds?.length)) return failed();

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
  const listed = (key: "withdrawnIds" | "unreadIds") => new Set(
    providerMatch.entries.flatMap((entry) => (entry[key] ?? []).map((id) => `${providerKey(entry.report.name)}|${id}`)));
  const withdrawn = listed("withdrawnIds");
  const unread = listed("unreadIds");
  const sourceKey = (row: WhatsOnRow) => `${providerKey(row.source.label)}|${row.sourceId}`;
  const grouped = new Map<WhatsOnKind, WhatsOnRow[]>();
  const replacedKinds = new Set<WhatsOnKind>();
  const add = (row: WhatsOnRow) => {
    if (!isWhatsOnKind(row.kind)) return;
    // Nothing below can put back a listing its source says is off.
    if (withdrawn.has(sourceKey(row))) {
      replacedKinds.add(row.kind);
      return;
    }
    const current = grouped.get(row.kind) ?? [];
    current.push(row);
    grouped.set(row.kind, current);
  };
  for (const entry of providerMatch.entries) {
    if (refreshed(entry)) entry.rows.forEach(add);
  }
  for (const kind of grouped.keys()) replacedKinds.add(kind);
  for (const row of previous.rows) {
    const source = providerKey(row.source.label);
    if (unread.has(sourceKey(row))) {
      add(row);
      continue;
    }
    const start = row.startsAt ? Date.parse(row.startsAt) : NaN;
    const inTicketmasterWindow = source !== "ticketmaster" || (start >= window.startMs && start <= window.endMs);
    if (refreshedKeys.has(source) && source !== "luma" && inTicketmasterWindow && !providerMatch.unavailable.has(whatsOnRowCity(row) as CityId)) {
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
  const write = await replaceGroupedKinds(store, grouped, now, generatedAt);
  const ok = !write.failed && providerMatch.unavailable.size === 0 && reports.every((report) => report.error === undefined);
  const { written } = write;

  return {
    ok,
    mode: "providers",
    written,
    observedAt: ok || written > 0 ? generatedAt : null,
    providers: reports,
  };
}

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
  store?: WhatsOnListingStore,
): Promise<WhatsOnRow[]> {
  const permission = permittedHarvestSource(QUESTION_ONE_SOURCE_ID);
  if (!permission.allowed) throw new HarvestRefusal(permission.message);
  const permittedFetch = createPermittedFetch({ source: permission.source, ...network });

  const observedAt = new Date(now).toISOString();
  // The walk starts at the ROW's url, never at a constant of this module.
  const { cards, detailsByUrl, unreadUrls } = await readQuestionOneDirectory({
    sourceUrl: permission.source.url,
    permittedFetch,
    init: () => ({
      headers: { "user-agent": "PubmaxxingBot/0.1 (+https://pubmaxxing.com)" },
      signal: AbortSignal.timeout(8_000),
    }),
  });

  const venueIndex = loadCanonicalVenueIndex();
  const rows = buildQuestionOneRows({ cards, detailsByUrl, observedAt, venueIndex }).rows as WhatsOnRow[];
  if (!store || unreadUrls.size === 0) return rows;
  // A venue it still names, with a slot or place we cannot read, keeps its stored night and that night's check date.
  const stored = await store.readAll({ kind: "quiz", city: "all" });
  if (stored.failed) throw new Error("stored quizzes could not be read");
  const placed = new Set(rows.filter((row) => row.venueId).map((row) => row.id));
  const kept = stored.rows.filter((row) => unreadUrls.has(row.source.url) && !placed.has(row.id));
  const keptIds = new Set(kept.map((row) => row.id));
  return [...rows.filter((row) => !keptIds.has(row.id)), ...kept];
}

/** The builders state a weekly slot's next date. This adds its later dates inside the horizon. */
function weeklyDates(rows: WhatsOnRow[], now: number): WhatsOnRow[] {
  return rows.flatMap((row) => {
    const dates = [row];
    if (!row.startsAt) return dates;
    const first = londonWallParts(new Date(row.startsAt));
    const day = DAY_NAMES[new Date(Date.UTC(first.year, first.month - 1, first.day)).getUTCDay()] ?? "";
    const time = `${first.hour}:${String(first.minute).padStart(2, "0")}`;
    let next = nextWeeklyOccurrence(day, time, row.startsAt);
    while (next && Date.parse(next) <= now + NIGHTS_AHEAD_MS) {
      dates.push({ ...row, startsAt: next });
      next = nextWeeklyOccurrence(day, time, next);
    }
    return dates;
  });
}

function defaultKindRefreshers(now: number, failed: string[], store: WhatsOnListingStore): Record<WhatsOnKind, () => Promise<WhatsOnRow[]>> {
  const observedAt = new Date(now).toISOString();
  const venueIndex = loadCanonicalVenueIndex();
  const attributes = Array.isArray(rawSportAttributes.rows) ? rawSportAttributes.rows : [];

  return {
    event: async () => [],
    quiz: async () => weeklyDates(await refreshQuestionOneQuiz(now, {}, store), now),
    // No deal source is read here, so the refresh clears the kind. Deals come
    // back only from a fresh, permitted harvest.
    deal: async () => [],
    music: async () =>
      weeklyDates(buildMusicResidencyRows({
        residencies: MUSIC_RESIDENCIES,
        from: observedAt,
        venueIndex,
      }) as WhatsOnRow[], now),
    sport: async () => {
      const options = {
        now,
        endMs: now + NIGHTS_AHEAD_MS,
      };
      const live = await fetchLiveSportFixtures(options);
      for (const { competition, reason } of live.failed) failed.push(`football-data.org ${competition}: ${reason}`);
      if (live.unreadIds.length > 0) console.warn(`[whats-on] football-data.org: ${live.unreadIds.length} matches unreadable, old rows kept`);

      // With a key, football-data.org alone answers for its leagues. The file cannot say a match is off,
      // so it is the source only when there is no key.
      const failedLeagues = live.failed.map(({ competition }) => competition);
      let fixtures = live.fixtures;
      if (!live.configured) {
        try {
          fixtures = dedupeFixtures(await fetchOpenFootballFixtures(options));
        } catch (error) {
          failedLeagues.push("Premier League");
          failed.push(`OpenFootball: ${errorText(error)}`);
        }
      }
      let kept: WhatsOnRow[] = [];
      if (failedLeagues.length > 0 || live.unreadIds.length > 0) {
        const stored = await store.readAll({ kind: "sport", city: "all" });
        if (stored.failed) throw new Error("stored fixtures could not be read");
        // A match that was read, or is off, has its answer. Its old row would show an old time.
        const answered = [...live.offIds, ...live.fixtures.map(({ id }) => id)];
        const isMatch = (row: WhatsOnRow, ids: readonly string[]) => ids.some((id) => row.id.startsWith(`sport-fixture-${id}-`));
        kept = stored.rows.filter((row) => row.id.startsWith("sport-fixture-") && !isMatch(row, answered) &&
          (isMatch(row, live.unreadIds) || failedLeagues.includes(fixtureLeague(row.title))));
      }
      return [...buildSportFixtureRows({
        attributeRows: attributes,
        fixtures,
        observedAt,
        venueIndex,
      }) as WhatsOnRow[], ...kept];
    },
  };
}

/** Who a failed kind is waiting for, in the alert a person reads. */
const KIND_SOURCE = { quiz: "Question One", deal: "deals", music: "weekly music", sport: "fixtures store" } as const;

/** The kinds a listings provider writes besides "event" (TICKETMASTER_SEGMENT_KIND). */
const PROVIDER_LISTED_KINDS: ReadonlySet<WhatsOnKind> = new Set(["music", "sport"]);

export type AllWhatsOnRefreshResult = OfficialWhatsOnRefreshResult & {
  kinds: WhatsOnKindRefreshReport[];
  /** Each source that could not be read or stored, by name and reason. Its old rows stand. */
  failed: string[];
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
  const failed = official.providers.flatMap((report) =>
    report.error !== undefined ? [`${report.name}: ${report.error}`]
      : report.matchStatus === "unavailable" ? [`${report.name}: pub index unavailable`] : []);
  if (official.mode === "providers" && !official.ok && failed.length === 0) failed.push("listings store: event write failed");
  const defaults = defaultKindRefreshers(now, failed, store);
  const refreshers = { ...defaults, ...(opts.refreshers ?? {}) };
  const kinds: WhatsOnKindRefreshReport[] = [];

  // Providers also list music and sport. Those rows were written by the lane
  // above, so a kind refresh keeps them beside its own rows.
  const providerKeys = new Set(providers.map((provider) => providerKey(provider.name)));

  for (const kind of ["quiz", "deal", "music", "sport"] as const) {
    try {
      const rows = (await refreshers[kind]()).filter((row) => row.kind === kind);
      const stored = PROVIDER_LISTED_KINDS.has(kind)
        ? await store.readAll({ kind, city: "all" })
        : { rows: [] as WhatsOnRow[] };
      if ("failed" in stored && stored.failed) {
        throw new Error(`${kind}: stored provider rows could not be read`);
      }
      const providerRows = stored.rows.filter(
        (row) =>
          row.kind === kind &&
          providerKeys.has(providerKey(row.source.label)),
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
        error: errorText(err),
      });
      failed.push(`${KIND_SOURCE[kind]}: ${errorText(err)}`);
    }
  }

  const staticFailure = failed.length > 0 || kinds.some((report) => report.error !== undefined);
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
    failed,
  };
}
