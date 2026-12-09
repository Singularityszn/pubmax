import "server-only";

// Store-first What's-On reader. Durable official-API rows win when present;
// the committed public/data/whats_on files remain the fallback. Expired rows
// are dropped here, matching filterNotPast on the serving spine.

import { preferDurableWhatsOn } from "@/lib/whatsOnListings";
import {
  rowInLanes,
  whatsOnListingStore,
  type WhatsOnListingLane,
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
  const store = opts.store ?? whatsOnListingStore();
  const snap = await store.readAll({
    ...(opts.listingId ? { listingId: opts.listingId } : {}),
    kind: opts.kind,
    lanes: opts.lanes,
    city: opts.city,
    sportStartsFrom: opts.now - POINT_ROW_GRACE_MS.sport,
    sportStartsBefore:
      opts.window === "tonight" ? tonightServiceWindow(opts.now).endMs : undefined,
  });
  if (snap.failed) {
    console.warn("[whats-on] durable listing read failed; using bundled fallback.");
  }
  const durable = snap.failed
    ? []
    : opts.kind
      ? snap.rows.filter((row) => row.kind === opts.kind)
      : snap.rows;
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
