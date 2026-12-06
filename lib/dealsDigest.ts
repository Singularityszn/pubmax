// Pure row primitives that lib/tonightListGrouping.ts groups Tonight's listings
// with, plus the note a grouped card shows. No fetch and no clock of its own.
// No em dashes or en dashes in any string this module builds (product-copy rule).

import { haversineKm } from "@/lib/haversine";
import type { WhatsOnRow } from "@/lib/whatsOn";

/** A viewer's rough location, used to resolve the "nearest" venue in a group. */
export type NearPoint = { lat: number; lng: number };

// Conservative text identity: Unicode compatibility form, case, and surrounding
// or repeated whitespace are ignored, but punctuation and wording still separate
// genuinely different listings. Same conservatism as rankTonightPicks' titleKey.
export function normaliseText(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en-GB").trim().replace(/\s+/g, " ");
}

// A venue's identity for the distinct-count: its resolved venueId when it has
// one, else its normalised place name.
export function venueIdentity(row: WhatsOnRow): string {
  if (typeof row.venueId === "string" && row.venueId.length > 0) return `id:${row.venueId}`;
  return `name:${normaliseText(typeof row.placeName === "string" ? row.placeName : "")}`;
}

export function startMs(row: WhatsOnRow): number {
  const ms = Date.parse(row.startsAt ?? "");
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

// Distance from a row's venue to the near point in km, or +Infinity when either
// side lacks a usable coordinate (so coordinate-less rows sort to the tail).
export function distanceKm(row: WhatsOnRow, near: NearPoint | null): number {
  if (!near || !Number.isFinite(near.lat) || !Number.isFinite(near.lng)) {
    return Number.POSITIVE_INFINITY;
  }
  if (typeof row.lat !== "number" || typeof row.lng !== "number") return Number.POSITIVE_INFINITY;
  if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) return Number.POSITIVE_INFINITY;
  return haversineKm([row.lng, row.lat], [near.lng, near.lat]);
}

// A row is usable for grouping when it carries a non-empty title and place name.
// Structurally malformed rows are skipped rather than throwing, so a bad row in
// the feed drops out instead of poisoning the digest.
export function isUsableRow(row: WhatsOnRow | null | undefined): row is WhatsOnRow {
  if (!row || typeof row !== "object") return false;
  if (typeof row.title !== "string" || normaliseText(row.title).length === 0) return false;
  if (typeof row.placeName !== "string" || row.placeName.trim().length === 0) return false;
  return true;
}

/**
 * The honest one-line note for a grouped card: "Same deal at 12 pubs". Null for a
 * single venue (nothing to disclose) so a lone listing shows no note. The count
 * is the real distinct-venue total, so the reader always knows a chain promotion
 * is exactly that, not twelve separate recommendations.
 */
export function dealDigestNote(venueCount: number): string | null {
  if (!Number.isFinite(venueCount) || venueCount <= 1) return null;
  return `Same deal at ${venueCount} pubs`;
}
