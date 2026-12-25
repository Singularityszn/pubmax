import type { MenuPrice } from "@/lib/menuCheck";
import type { PintDropRating } from "@/lib/pintDropRating";
// InstaPint feed model — a pure, testable normalizer over the public Pint Drops
// API. No React, no fetch, no side effects.

import type { Route } from "next";
import type { Provenance } from "@/lib/curation";
import { isLiveLastTrainDecision } from "@/lib/lastTrainBadge";
import type { LastPintDecisionKind } from "@/lib/tfl";
import { venueMapUrl as buildVenueMapUrl } from "@/lib/venueMapUrl";
import { statedDrinkMeasure, type DrinkMeasure } from "@/lib/drinkMeasure";

// The public read shape as it arrives over the wire from GET /api/pint-drops
// ({ drops: [...] }). Kept structural (not imported from the store's DTO type)
// so this module has no server coupling — the fields are exactly the public
// InstaPint payload documented on the route.
export type PintDropDTO = {
  verifiedContributor?: true;
  menuPrices?: MenuPrice[];
  id: string;
  handle: string;
  priceGbp: number | null;
  measure?: DrinkMeasure;
  measureLabel?: string;
  drink: string;
  rating?: PintDropRating;
  passedDownNote: string;
  era: string;
  provenance: Provenance;
  venueId: string;
  createdAt: string;
  vibeTags?: string[];
  pintPhotoUrl: string | null;
  venuePhotoUrl: string | null;
  // Server-resolved pub name + "open on the map" link (PRD §9). The GET route
  // enriches every drop from the venue index so a card never has to surface the
  // raw content-hashed `venue-…` id. Optional so an unenriched/legacy payload
  // (or a demo seed for an id the dataset no longer carries) still normalises.
  venueName?: string;
  venueMapUrl?: string;
  /** Approved owned avatar serve path for linked handles only. */
  avatarUrl?: string;
  optimistic?: OptimisticSpillState;
  /**
   * Optional Last Train context captured when the Spill was posted (Wave F0).
   * When both fields are present and the decision is a live kind, the feed card
   * may stamp an honest "before/after the last train" badge. Absent on most
   * drops — never invent these client-side.
   */
  leaveByIso?: string | null;
  lastTrainDecision?: LastPintDecisionKind | null;
};

export type OptimisticSpillState = {
  state: "pending" | "uploading" | "failed";
  message: string;
  uploadProgress: number | null;
  canRetry: boolean;
  clientRequestId: string;
  /** When a retry began. The first send began at the drop's createdAt. */
  sentAt?: string;
};

// A normalized feed item. `type` is a lane discriminant so the surface can grow
// beyond raw pint drops (crawl stories, cheap-pint highlights) without the card
// needing to know which lane produced it. Every lane resolves to this one shape.
type FeedItemType = "pint_drop" | "crawl_story" | "cheap_pint";

export type FeedItem = {
  verifiedContributor?: true;
  menuPriceCount?: number;
  type: FeedItemType;
  id: string;
  createdAt: string;
  handle: string;
  venueId: string;
  /** Approved owned avatar serve path for linked handles only. */
  avatarUrl?: string;
  // The human pub name, server-resolved from venueId (PRD §9). A friendly
  // fallback ("A London pub") when the id is unresolved — the card NEVER renders
  // the raw `venue-…` id.
  venueName: string;
  // "/map?sel=…" — tapping the venue opens the map with this pub selected.
  venueMapUrl: Route;
  // Non-null photo URLs only, pint photo first (the hero of an InstaPint card),
  // then the venue selfie. Empty when a drop is text-only → card renders a
  // typographic "receipt" instead.
  photoUrls: string[];
  caption: string;
  priceGbp: number | null;
  measure?: DrinkMeasure;
  measureLabel?: string;
  vibeTags: string[];
  provenance: Provenance;
  drink: string;
  era: string;
  /** Optional Last Train leave-by ISO from the drop DTO (Wave F0). */
  leaveByIso?: string | null;
  /** Optional Last Pint decision kind from the drop DTO (Wave F0). */
  lastTrainDecision?: LastPintDecisionKind | null;
};

// The friendly label shown when an id has no resolvable pub name — kept here so
// the server route, the normalizer, and any test agree on one string.
const VENUE_FALLBACK_LABEL = "A London pub";

/**
 * Normalise one public Pint Drop DTO into a FeedItem. Collects the non-null
 * photo URLs (pint first, then venue) into `photoUrls`, coerces the optional
 * vibeTags to an array, and folds the drink + passed-down note into a caption.
 * Pure — never trusts field presence beyond the documented DTO shape.
 */
export function normalizePintDrop(dto: PintDropDTO): FeedItem {
  const photoUrls = [dto.pintPhotoUrl, dto.venuePhotoUrl].filter(
    (url): url is string => typeof url === "string" && url.length > 0,
  );
  // Prefer the server-resolved name; fall back to the friendly label so the raw
  // venue id is never surfaced. The link prefers the server's venueMapUrl but is
  // reconstructable from the id for older payloads.
  const venueName =
    typeof dto.venueName === "string" && dto.venueName.trim().length > 0
      ? dto.venueName
      : VENUE_FALLBACK_LABEL;
  const venueMapUrl =
    typeof dto.venueMapUrl === "string" && dto.venueMapUrl.length > 0
      ? // The server builds this field with venueMapUrl().
        (dto.venueMapUrl as Route)
      : buildVenueMapUrl(dto.venueId);
  const item: FeedItem = {
    type: "pint_drop",
    ...(dto.verifiedContributor === true ? { verifiedContributor: true } : {}),
    ...(dto.menuPrices?.length ? { menuPriceCount: dto.menuPrices.length } : {}),
    id: dto.id,
    createdAt: dto.createdAt,
    handle: dto.handle,
    venueId: dto.venueId,
    venueName,
    venueMapUrl,
    photoUrls,
    caption: dto.passedDownNote ?? "",
    priceGbp: dto.priceGbp ?? null,
    measure: statedDrinkMeasure(dto.measure) ?? undefined,
    measureLabel: dto.measureLabel,
    vibeTags: Array.isArray(dto.vibeTags) ? dto.vibeTags : [],
    provenance: dto.provenance,
    drink: dto.drink ?? "",
    era: dto.era ?? "",
  };
  if (dto.leaveByIso != null && dto.leaveByIso !== "") {
    item.leaveByIso = dto.leaveByIso;
  }
  if (isLiveLastTrainDecision(dto.lastTrainDecision)) {
    item.lastTrainDecision = dto.lastTrainDecision;
  }
  if (dto.avatarUrl) item.avatarUrl = dto.avatarUrl;
  return item;
}

// ── Bar-Tab composition (issue #36) ───────────────────────────────────────────

// One entry in a venue's Bar-Tab grid — an IG-profile-style tile. A `photo`
// tile leads with its hero image; a `receipt` tile is a mini typographic card
// for a text-only drop, so the grid is never a gap. Both link to /p/[id].
export type BarTabTile = {
  verifiedContributor?: true;
  menuPriceCount?: number;
  id: string;
  kind: "photo" | "receipt";
  photoUrl: string | null;
  priceGbp: number | null;
  measure?: DrinkMeasure;
  measureLabel?: string;
  drink: string;
  handle: string;
  note: string;
  createdAt: string;
};

export type BarTab = {
  tileCount: number;
  photoCount: number;
  // The venue header compares only visible, explicitly measured pints.
  cheapestGbp: number | null;
  tiles: BarTabTile[];
};

/**
 * Compose a venue's Bar-Tab grid from ALREADY-VISIBILITY-FILTERED FeedItems
 * (the caller passes the output of the store's `listVisible(venueId)`, so the
 * #29 visibility guarantees — no friends/legacy leak, anonymous shows the safe
 * label — hold by construction; this function adds NO drops the caller didn't
 * hand it). Newest-first, photo tiles + receipt tiles for text-only drops. Pure.
 */
export function buildBarTab(items: FeedItem[]): BarTab {
  const ordered = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const tiles: BarTabTile[] = ordered.map((item) => {
    const photoUrl = item.photoUrls[0] ?? null;
    return {
      id: item.id,
      ...(item.menuPriceCount ? { menuPriceCount: item.menuPriceCount } : {}),
      kind: photoUrl ? "photo" : "receipt",
      photoUrl,
      priceGbp: item.priceGbp,
      measure: item.measure,
      measureLabel: item.measureLabel,
      drink: item.drink,
      handle: item.handle,
      ...(item.verifiedContributor ? { verifiedContributor: true } : {}),
      note: item.caption,
      createdAt: item.createdAt,
    };
  });
  const prices = ordered
    .filter((i) => i.measure === "pint")
    .map((i) => i.priceGbp)
    .filter((p): p is number => typeof p === "number" && Number.isFinite(p) && p > 0);
  const cheapestGbp = prices.length ? Math.min(...prices) : null;
  return {
    tileCount: tiles.length,
    photoCount: tiles.filter((t) => t.kind === "photo").length,
    cheapestGbp,
    tiles,
  };
}
