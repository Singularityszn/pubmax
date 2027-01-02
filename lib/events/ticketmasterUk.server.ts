import "server-only";

// Ticketmaster Discovery for the whole UK, for the What's-On cron.
//
// The request-time lane (lib/events/ticketmaster.ts) asks for one page of one
// city inside a 3s budget. The cron makes one countryCode=GB query over the
// window it is given (today and the next 14 days) and keeps every row with a
// point. The store files each row under its city.
//
// QUOTA. Discovery allows 5 requests a second and 5,000 a day, and a query
// may not page past its 1,000th result. When a window holds more than that,
// it is split into two smaller date windows until each fits. The call count
// follows UK listing volume. Calls run one at a time, 250 ms apart.

import { openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { RefreshReadError } from "@/lib/events/provider";
import { normaliseTicketmasterEvents, withdrawnTicketmasterIds } from "@/lib/whatson/eventNormalise.mjs";
import type { WhatsOnRow } from "@/lib/whatsOn";

const ENV_VAR = "TICKETMASTER_API_KEY";
const TICKETMASTER_UK_PAGE_SIZE = 200;
/** Discovery refuses size x page past 1,000. */
const TICKETMASTER_UK_MAX_PAGES = 5;
const REQUEST_GAP_MS = 250;
const REQUEST_TIMEOUT_MS = 10_000;


export type TicketmasterUkNetwork = {
  fetchImpl?: typeof fetch;
  pause?: (ms: number) => Promise<void>;
};

type DiscoveryPage = { page?: { totalPages?: unknown; totalElements?: unknown }; _embedded?: { events?: unknown } };

function readKey(): string | undefined {
  const value = process.env[ENV_VAR];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function toTmInstant(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function pageUrl(
  key: string,
  window: { startMs: number; endMs: number },
  page: number,
): URL {
  const url = openDataSourceUrl("ticketmaster-discovery", "");
  url.search = new URLSearchParams({
    apikey: key,
    countryCode: "GB",
    startDateTime: toTmInstant(window.startMs),
    endDateTime: toTmInstant(window.endMs),
    size: String(TICKETMASTER_UK_PAGE_SIZE),
    page: String(page),
    sort: "date,asc",
  }).toString();
  return url;
}

function readPage(payload: DiscoveryPage, page: number, expectedTotal?: number): { totalPages: number; totalElements: number } {
  const totalPages = payload?.page?.totalPages;
  const totalElements = payload?.page?.totalElements;
  if (typeof totalPages !== "number" || !Number.isInteger(totalPages) || totalPages < 0 ||
      typeof totalElements !== "number" || !Number.isSafeInteger(totalElements) || totalElements < 0 ||
      totalPages !== Math.ceil(totalElements / TICKETMASTER_UK_PAGE_SIZE) ||
      (expectedTotal !== undefined && totalElements !== expectedTotal)) {
    throw new Error("Ticketmaster page metadata incomplete");
  }
  const events = payload._embedded?.events;
  const expectedCount = Math.min(TICKETMASTER_UK_PAGE_SIZE, Math.max(0, totalElements - page * TICKETMASTER_UK_PAGE_SIZE));
  if (events === undefined ? expectedCount !== 0 : !Array.isArray(events) || events.length !== expectedCount) {
    throw new Error("Ticketmaster event list incomplete");
  }
  if (Array.isArray(events) && events.some((event) =>
    !event || typeof event !== "object" || Array.isArray(event) ||
    typeof event.id !== "string" || !event.id.trim())) {
    throw new Error("Ticketmaster event entry invalid");
  }
  return { totalPages, totalElements };
}

/** An entry without a name or a date block is not a listing we can read. A cancelled one needs neither. */
function unreadableIds(payload: DiscoveryPage, withdrawn: ReadonlySet<string>): string[] {
  const events = ((payload._embedded?.events ?? []) as { id: string; name?: unknown; dates?: { start?: unknown } }[])
    .filter((event) => !withdrawn.has(event.id.trim()));
  const ids = events.filter((event) => typeof event.name !== "string" || !event.name.trim() || !event.dates?.start).map((event) => event.id);
  if (ids.length > 0 && ids.length * 2 >= events.length) throw new Error("Ticketmaster events unreadable");
  return ids;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Every UK listing with a point for the window. A failed page throws, so a
 * part read never replaces the stored rows. A few unreadable entries are named,
 * so the refresh keeps what it stored for them. Cancelled ones are named even when the read fails.
 */
export async function fetchTicketmasterUkRows(
  ctx: { now: number; window: { startMs: number; endMs: number } },
  network: TicketmasterUkNetwork = {},
): Promise<{ rows: WhatsOnRow[]; unreadIds: string[]; withdrawnIds: string[] }> {
  const apiKey = readKey();
  if (!apiKey) return { rows: [], unreadIds: [], withdrawnIds: [] };
  const key: string = apiKey;
  const fetchImpl = network.fetchImpl ?? fetch;
  const pause = network.pause ?? sleep;
  const observedAt = new Date(ctx.now).toISOString();
  const byId = new Map<string, WhatsOnRow>();
  const unreadIds: string[] = [];
  const withdrawn = new Set<string>();
  let first = true;

  async function readWindow(window: { startMs: number; endMs: number }): Promise<void> {
    let expectedTotal: number | undefined;
    for (let page = 0; page < TICKETMASTER_UK_MAX_PAGES; page += 1) {
      if (!first) await pause(REQUEST_GAP_MS);
      first = false;
      const res = await fetchImpl(pageUrl(key, window, page), {
        headers: { accept: "application/json", "user-agent": "PUBMAXX-whats-on/1" },
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.arrayBuffer();
        throw new Error(`Ticketmaster Discovery API returned ${res.status}`);
      }
      const payload = (await res.json()) as DiscoveryPage;
      for (const id of withdrawnTicketmasterIds(payload)) withdrawn.add(id);
      const metadata = readPage(payload, page, expectedTotal);
      expectedTotal = metadata.totalElements;
      if (page === 0 && metadata.totalPages > TICKETMASTER_UK_MAX_PAGES) {
        const start = Math.floor(window.startMs / 1000);
        const end = Math.floor(window.endMs / 1000);
        const middle = Math.floor((start + end) / 2);
        if (middle <= start) throw new Error("Ticketmaster window exceeds page limit");
        await readWindow({ startMs: start * 1000, endMs: middle * 1000 });
        await readWindow({ startMs: (middle + 1) * 1000, endMs: end * 1000 });
        return;
      }
      const { rows } = normaliseTicketmasterEvents(payload, { observedAt });
      unreadIds.push(...unreadableIds(payload, withdrawn));
      for (const row of rows as WhatsOnRow[]) {
        if (typeof row.lat === "number" && typeof row.lng === "number") byId.set(row.id, row);
      }
      if (page + 1 >= metadata.totalPages) return;
    }
    throw new Error("Ticketmaster window exceeds page limit");
  }
  try {
    await readWindow(ctx.window);
  } catch (error) {
    throw new RefreshReadError(error, [...withdrawn]);
  }
  return { rows: [...byId.values()], unreadIds, withdrawnIds: [...withdrawn] };
}

/** The refresh-lane provider. Configured when the key is set. */
export function createTicketmasterUkRefreshProvider(network: TicketmasterUkNetwork = {}) {
  return {
    name: "ticketmaster",
    isConfigured: () => readKey() !== undefined,
    fetchRefresh: (ctx: { now: number; window: { startMs: number; endMs: number } }) =>
      fetchTicketmasterUkRows(ctx, network),
  };
}
