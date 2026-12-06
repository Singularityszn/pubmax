import "server-only";

// Luma's public UK events, read from the pages a signed-out visitor sees.
//
// Luma publishes no listings API, and its app's own API is not ours to call.
// Each discover page carries its soonest events in the served HTML, so the
// reader takes /discover, keeps every place whose timezone is Europe/London,
// and reads that place's page. Every request goes through the `luma-discover`
// source-policy row and its permitted fetch, one at a time, with a pause.
//
// A READ THAT DID NOT FINISH THROWS. The refresh replaces Luma's whole future
// window with what one run read, so a part read would remove the events on the
// pages it did not reach. A throw keeps the stored rows instead.

import { normaliseLumaEntries } from "@/lib/whatson/eventNormalise.mjs";
import type { WhatsOnRow } from "@/lib/whatsOn";
import {
  createPermittedFetch,
  HarvestRefusal,
  permittedHarvestSource,
} from "../../scripts/lib/permittedHarvestFetch.mjs";

const LUMA_SOURCE_ID = "luma-discover";

const UK_TIMEZONE = "Europe/London";
/** Luma listed one UK place on 5 Dec 2026. A jump past this is a page change. */
const MAX_UK_PLACES = 20;
const PAGE_PAUSE_MS = 1_000;
const REQUEST_TIMEOUT_MS = 10_000;
const NEXT_DATA = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/;

type LumaPlace = { slug: string; name: string };

export type LumaNetwork = {
  fetchImpl?: typeof fetch;
  robots?: (url: string) => Promise<{ allowed: boolean; evidence: string }>;
  pause?: (ms: number) => Promise<void>;
};

function readNextData(html: string, page: string): unknown {
  const match = NEXT_DATA.exec(html);
  if (!match) throw new Error(`Luma ${page}: page data missing`);
  try {
    return JSON.parse(match[1] ?? "");
  } catch {
    throw new Error(`Luma ${page}: page data unreadable`);
  }
}

function collectPlaces(value: unknown, into: Map<string, LumaPlace>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectPlaces(item, into);
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  const { slug, name, timezone, api_id: apiId } = record;
  if (
    typeof apiId === "string" &&
    apiId.startsWith("discplace-") &&
    typeof slug === "string" &&
    /^[a-z0-9-]+$/.test(slug) &&
    typeof name === "string" &&
    timezone === UK_TIMEZONE
  ) {
    into.set(slug, { slug, name });
  }
  for (const child of Object.values(record)) collectPlaces(child, into);
}

/** The UK places a /discover page lists. */
function lumaUkPlaces(discoverHtml: string): LumaPlace[] {
  const places = new Map<string, LumaPlace>();
  const data = readNextData(discoverHtml, "/discover") as { props?: { pageProps?: { initialData?: { places?: unknown } } } };
  const entries = data?.props?.pageProps?.initialData?.places;
  const wrapped = Array.isArray(entries) ? entries.map((entry) => (entry as { place?: Record<string, unknown> } | null)?.place) : undefined;
  if (!wrapped || wrapped.some((place) => !place || typeof place !== "object" || typeof place.api_id !== "string" || typeof place.slug !== "string" || typeof place.name !== "string" || typeof place.timezone !== "string")) throw new Error("Luma /discover: unrecognized places");
  collectPlaces(wrapped, places);
  return [...places.values()];
}

/** The event entries one place page carries in its served HTML. */
function lumaPlaceEntries(placeHtml: string, slug: string): unknown[] {
  const data = readNextData(placeHtml, `/${slug}`) as {
    props?: { pageProps?: { initialData?: { data?: { events?: unknown } } } };
  };
  const events = data.props?.pageProps?.initialData?.data?.events;
  if (!Array.isArray(events)) throw new Error(`Luma /${slug}: no event list`);
  return events;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function readPage(
  permittedFetch: (url: string, init?: RequestInit) => Promise<Response>,
  url: string,
): Promise<string> {
  const response = await permittedFetch(url, {
    headers: {
      accept: "text/html",
      "user-agent": "Mozilla/5.0 (compatible; PubmaxxingBot/0.1; +https://pubmaxxing.com)",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.arrayBuffer();
    throw new Error(`Luma ${new URL(url).pathname} returned ${response.status}`);
  }
  return response.text();
}

export type LumaRefresh = {
  rows: WhatsOnRow[];
  places: string[];
  privateIds: string[];
};

export class LumaRefreshError extends Error {
  constructor(error: unknown, readonly privateIds: string[]) {
    super(error instanceof Error ? error.message : String(error));
  }
}

function lumaEntryId(entry: unknown): string | undefined {
  if (!entry || typeof entry !== "object") return undefined;
  const record = entry as { api_id?: unknown; event?: { api_id?: unknown } | null };
  const inner = typeof record.event?.api_id === "string" ? record.event.api_id.trim() : "";
  const outer = typeof record.api_id === "string" ? record.api_id.trim() : "";
  return inner || outer || undefined;
}

/**
 * Every public in-person UK event the Luma discover pages show, as rows.
 * Throws HarvestRefusal before any request when the source row is missing or
 * refused.
 */
export async function refreshLumaEvents(
  now: number,
  network: LumaNetwork = {},
): Promise<LumaRefresh> {
  const permission = permittedHarvestSource(LUMA_SOURCE_ID);
  if (!permission.allowed) throw new HarvestRefusal(permission.message);
  const permittedFetch = createPermittedFetch({
    source: permission.source,
    fetchImpl: network.fetchImpl,
    robots: async () => ({ allowed: true, evidence: "Captain approved public Luma pages" }),
  });
  const pause = network.pause ?? sleep;

  const discoverUrl = permission.source.url;
  const places = lumaUkPlaces(await readPage(permittedFetch, discoverUrl));
  if (places.length > MAX_UK_PLACES) {
    throw new Error(`Luma /discover listed ${places.length} UK places, more than ${MAX_UK_PLACES}`);
  }

  const observedAt = new Date(now).toISOString();
  const rows = new Map<string, WhatsOnRow>();
  const privateIds = new Set<string>();
  try {
    for (const place of places) {
      for (const path of [`/${place.slug}`, `/${place.slug}/map`]) {
        await pause(PAGE_PAUSE_MS);
        const url = new URL(path, discoverUrl).href;
        const entries = lumaPlaceEntries(await readPage(permittedFetch, url), path.slice(1));
        let malformed = false;
        for (const entry of entries) {
          const id = lumaEntryId(entry);
          if (!entry || typeof entry !== "object" || !("event" in entry) || !entry.event || typeof entry.event !== "object" || !("api_id" in entry.event) || typeof entry.event.api_id !== "string" || !entry.event.api_id.trim()) {
            if (id) privateIds.add(id);
            malformed = true;
            continue;
          }
          const row = normaliseLumaEntries([entry], { observedAt }).rows[0] as WhatsOnRow | undefined;
          if (row) rows.set(row.sourceId ?? row.id, row);
          else if (id) privateIds.add(id);
        }
        if (malformed) throw new Error(`Luma ${path}: unrecognized event entry`);
      }
    }
  } catch (error) {
    throw new LumaRefreshError(error, [...privateIds]);
  }
  return { rows: [...rows.values()].filter((row) => !row.sourceId || !privateIds.has(row.sourceId)), places: places.map((place) => place.slug), privateIds: [...privateIds] };
}

/** The refresh-lane provider. Luma needs no key, so it is always configured. */
export function createLumaRefreshProvider(network: LumaNetwork = {}) {
  return {
    name: "luma",
    isConfigured: () => true,
    fetchRefresh: async ({ now }: { now: number }) => await refreshLumaEvents(now, network),
  };
}
