import "server-only";

// Store-first What's-On reader. Durable official-API rows win when present;
// the committed public/data/whats_on files remain the fallback. Expired rows
// are dropped here, matching filterNotPast on the serving spine.
//
// The stored rows are held for a minute, because they change only when an import
// runs. Each call still picks its own rows from them for its own `now`.

import { cachedStableValue } from "@/lib/stableValueCache.server";
import { preferDurableWhatsOn } from "@/lib/whatsOnListings";
import {
  matchesQuery,
  rowInLanes,
  whatsOnListingStore,
  type WhatsOnListingLane,
  type WhatsOnListingQuery,
  type WhatsOnListingSnapshot,
  type WhatsOnListingStore,
} from "@/lib/whatsOnListingStore";
import {
  filterNotPast,
  filterTonight,
  POINT_ROW_GRACE_MS,
  tonightServiceWindow,
  type WhatsOnKind,
  type WhatsOnRow,
} from "@/lib/whatsOn";

export type LoadServedWhatsOnListingsOpts = {
  listingId?: string;
  store?: WhatsOnListingStore;
  bundled: WhatsOnRow[];
  now: number;
  kind?: WhatsOnKind;
  /** Serves only these lanes, from the store and from the bundled rows. */
  lanes?: readonly WhatsOnListingLane[];
  window?: "tonight";
  /** The city served. Absent means London. */
  city?: string;
};

export type ServedWhatsOnListings = {
  rows: WhatsOnRow[];
  providerObservedAt: string | null;
  readStatus: "ready" | "degraded";
};

const HELD_MS = 60_000;
const HELD_QUERIES_MAX = 32;

// The sport start moves with `now`, so it stays out of the key.
function heldKey({ city, kind, lanes, sportStartsBefore }: WhatsOnListingQuery): string {
  const laneKeys = lanes?.map((lane) => JSON.stringify([lane.kind, lane.sources && [...lane.sources].sort()])).sort();
  return JSON.stringify([city ?? "london", kind, laneKeys, sportStartsBefore]);
}

/** The stored rows up to a minute old, frozen because callers share them. A failed read is not held. */
function readHeldListings(query: WhatsOnListingQuery): Promise<WhatsOnListingSnapshot> {
  return cachedStableValue(
    "whats-on-listings",
    heldKey(query),
    HELD_MS,
    async () => {
      const snap = await whatsOnListingStore().readAll(query);
      return {
        ...snap,
        rows: snap.rows.map((row) => Object.freeze({ ...row, source: Object.freeze({ ...row.source }) })),
      };
    },
    (snap) => !snap.failed,
    HELD_QUERIES_MAX,
  );
}

function freshestObservedAt(rows: WhatsOnRow[]): string | null {
  return rows.reduce<string | null>((latest, row) => {
    if (latest === null || Date.parse(row.observedAt) > Date.parse(latest)) {
      return row.observedAt;
    }
    return latest;
  }, null);
}

export async function loadServedWhatsOnListingsWithFreshness(
  opts: LoadServedWhatsOnListingsOpts,
): Promise<ServedWhatsOnListings> {
  const query: WhatsOnListingQuery = {
    ...(opts.listingId ? { listingId: opts.listingId } : {}),
    kind: opts.kind,
    lanes: opts.lanes,
    city: opts.city,
    sportStartsFrom: opts.now - POINT_ROW_GRACE_MS.sport,
    sportStartsBefore:
      opts.window === "tonight" ? tonightServiceWindow(opts.now).endMs : undefined,
  };
  const snap = opts.listingId || opts.store
    ? await (opts.store ?? whatsOnListingStore()).readAll(query)
    : await readHeldListings(query);
  if (snap.failed) {
    console.warn("[whats-on] durable listing read failed; using bundled fallback.");
  }
  const durable = snap.failed ? [] : snap.rows.filter((row) => matchesQuery(row, query));
  const lanes = opts.lanes;
  const bundled = opts.bundled.filter(
    (row) => (!opts.listingId || row.id === opts.listingId) && (!opts.kind || row.kind === opts.kind) && (!lanes || rowInLanes(row, lanes)),
  );
  const activeDurable = filterNotPast(durable, opts.now);
  const observedDurable =
    opts.window === "tonight" ? filterTonight(activeDurable, opts.now) : activeDurable;
  return {
    rows: preferDurableWhatsOn(durable, bundled, opts.now),
    providerObservedAt: freshestObservedAt(observedDurable),
    readStatus: snap.failed ? "degraded" : "ready",
  };
}

export async function loadServedWhatsOnListings(
  opts: LoadServedWhatsOnListingsOpts,
): Promise<WhatsOnRow[]> {
  return (await loadServedWhatsOnListingsWithFreshness(opts)).rows;
}
