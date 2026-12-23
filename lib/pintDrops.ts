// SERVER-ONLY module. This is the storage-agnostic core of the Pint Drop domain:
// the trust-boundary validation, the in-memory store, the durable rate limiter
// (imports @/lib/supabase → node:crypto), and the visibility gating. It must
// never be imported from a "use client" component — doing so drags the Supabase
// admin client (and node:crypto) into the browser bundle and breaks the webpack
// build. The BROWSER-SAFE surface (allowlists, labels, DTO shapes) lives in
// lib/pintDropShared.ts and is re-exported below, so client code imports that
// module and validation/UI can never drift. Same pattern as lib/reactionsStore.ts
// (server) over lib/reactions.ts (browser-safe).

import "server-only";

import { randomUUID } from "crypto";

import { isPintDropRating, type PintDropRating } from "@/lib/pintDropRating";
import { HANDLE_MAX, normalizeHandle as normalizeHandleCore } from "@/lib/handleNormalize";
import type { CityId } from "@/lib/cities";
import { venueIdMatchesCity } from "@/lib/cityVenueIds";
import { demoContentEnabled } from "@/lib/demoContent";
import type { Provenance } from "@/lib/curation";
import {
  cleanDrinkMeasure,
  cleanDrinkMeasureLabel,
  measureIsPint,
  measureNamedInDrinkText,
  MEASURE_ASK_LINE,
} from "@/lib/drinkMeasure";
import {
  demoDropsFor,
  demoPintDrops,
  demoPintDropsForCity,
} from "@/lib/pintDropSeeds";
import {
  ANON_HANDLE_LABEL,
  cleanVisibility,
  DEFAULT_VISIBILITY,
  PINT_DROP_MAX_NOTE,
  VIBE_TAGS,
  VISIBILITIES,
  type PintDrop,
  type PintDropInput,
  type PintDropStatus,
  type ValidationResult,
  type VibeTag,
  type ViewerContext,
  type Visibility,
} from "@/lib/pintDropShared";
import { isLiveLastTrainDecision } from "@/lib/lastTrainBadge";
import {
  confirmationIsLive,
  type PintDropConfirmation,
} from "@/lib/pintDropConfirmation";
import { londonDayKey } from "@/lib/pintContributions";
import { applyE2ERateLimitAllowance } from "@/lib/e2eRateLimitAllowance";
import {
  checkRateLimitDurableDetailed,
  isSupabaseConfigured,
} from "@/lib/supabase";
import { log } from "@/lib/log";
import { refundRateLimitHit } from "@/lib/rateLimitRefund.server";
import { cleanText } from "@/lib/textClean";

/** Unscoped feed/map reads: keep Manchester venue ids off the London surface. */
export function dropMatchesCityScope(
  venueId: string,
  cityId?: CityId | null,
): boolean {
  const scoped = cityId ?? "london";
  return venueIdMatchesCity(venueId, scoped);
}

// Re-export the browser-safe surface so existing importers (and tests) that pull
// these from @/lib/pintDrops keep working — single source of truth in
// lib/pintDropShared.ts, no drift.
export {
  ANON_HANDLE_LABEL,
  cleanVisibility,
  DEFAULT_VISIBILITY,
  VIBE_TAGS,
  VISIBILITIES,
  type PintDrop,
  type PintDropInput,
  type PintDropStatus,
  type ValidationResult,
  type VibeTag,
  type ViewerContext,
  type Visibility,
};

/** Moderator review lanes. `reported` is a queue view over visible rows with
 * an unreviewed report, and `confirmed` a queue view over visible rows that
 * carry a minted confirmation. Neither is a persisted Pint Drop status: the
 * review state a drop actually holds is its `confirmation` record, and the
 * queue only names the lane a moderator is looking at. */
export type PintDropReviewStatus = "hidden" | "pending" | "reported" | "confirmed";

const VIBE_TAG_SET: ReadonlySet<string> = new Set(VIBE_TAGS);
const MAX_VIBE_TAGS = 4;

/**
 * Normalise an untrusted vibe-tag list: accept only allow-listed tags
 * (case-insensitively), dedupe, and cap at MAX_VIBE_TAGS. Never trusts the
 * client — an unknown or malformed tag is silently dropped, not stored.
 */
export function cleanVibeTags(value: unknown): VibeTag[] {
  if (!Array.isArray(value)) return [];
  const out: VibeTag[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().toLowerCase();
    if (VIBE_TAG_SET.has(tag) && !out.includes(tag as VibeTag)) {
      out.push(tag as VibeTag);
      if (out.length >= MAX_VIBE_TAGS) break;
    }
  }
  return out;
}

// Visibility allowlist, default, the withheld-handle label, and cleanVisibility
// now live in the browser-safe lib/pintDropShared.ts (imported + re-exported
// above) so the composer can reuse them without pulling this server module.

// Trust boundary. Never lazy here: the client is untrusted. Strip anything that
// could be HTML/script, cap lengths, and clamp the price to a sane pub range.
const MAX_NOTE = PINT_DROP_MAX_NOTE;
const MAX_DRINK = 60;
const MAX_ERA = 40;
const MAX_PRICE = 20; // a £40 "pint" is a typo or abuse, not a data point.
// Outlier FLOOR (feat/price-drops-v2): a sub-£1 "pint" is a fat-fingered entry
// (£4.50 typed as £0.45) or deliberate noise, never a real London price — reject
// it server-side just like the > £20 ceiling. Mirrored by the DB CHECK in
// migration 0040 (defence in depth) and by the composer's inputMode UI.
const MIN_PRICE = 1;

/**
 * Validate + normalise an untrusted submission into a persistable Pint Drop.
 * A drop must carry at least one signal: a price OR a passed-down note.
 * Provenance follows the evidence: a priced drop is `contributor`
 * (photo/price evidence), a note-only drop is an unverifiable `anecdote`.
 */
export function validatePintDrop(input: unknown): ValidationResult {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Missing submission body." };
  }
  const raw = input as Record<string, unknown>;

  const venueId = cleanText(raw.venueId, 64);
  if (!venueId) return { ok: false, error: "Choose a venue." };

  const handle = normalizeViewerHandle(cleanText(raw.handle, HANDLE_MAX));
  if (!handle) return { ok: false, error: "Add a contributor handle." };

  const note = cleanText(raw.passedDownNote, MAX_NOTE);

  let priceGbp: number | null = null;
  if (raw.priceGbp !== undefined && raw.priceGbp !== null && raw.priceGbp !== "") {
    const parsed = Number(raw.priceGbp);
    if (!Number.isFinite(parsed)) return { ok: false, error: "Price must be a number." };
    if (parsed < MIN_PRICE || parsed > MAX_PRICE) {
      return { ok: false, error: `Price must be between £${MIN_PRICE} and £${MAX_PRICE}.` };
    }
    priceGbp = Math.round(parsed * 100) / 100;
  }

  if (priceGbp === null && !note) {
    return { ok: false, error: "Add a price or a passed-down note." };
  }

  // WHAT SERVING THE PRICE IS ABOUT (battle test D04). The pint lane, the pin
  // band, the cheapest buckets and the Pint Index read pint rows only, so the
  // measure has to arrive with the figure rather than be inferred from free
  // text afterwards. Absent collapses to `pint`, which is what the lane already
  // assumed of every row written before migration 0147.
  const measure = cleanDrinkMeasure(raw.measure);
  const measureLabel =
    measure === "other" ? cleanDrinkMeasureLabel(raw.measureLabel) : "";
  const drink = cleanText(raw.drink, MAX_DRINK);

  // A drop that CALLS ITSELF a half while claiming the pint measure is the
  // exact row this defect was found over. Refuse it and hand the drinker the
  // control that says it properly, rather than storing a contradiction or
  // silently overriding what they picked. Only a PRICED drop is refused: a
  // passed-down memory about "halves at 40p" is a story, not a price lane.
  if (priceGbp !== null && measureIsPint(measure) && measureNamedInDrinkText(drink)) {
    return { ok: false, error: MEASURE_ASK_LINE };
  }

  let rating: PintDropRating | undefined;
  if (raw.rating !== undefined && raw.rating !== null && raw.rating !== "") {
    const parsed = typeof raw.rating === "string" ? Number(raw.rating) : raw.rating;
    if (!isPintDropRating(parsed)) return { ok: false, error: "Pick 1 to 5 stars." };
    rating = parsed;
  }

  const provenance: Provenance = priceGbp !== null ? "contributor" : "anecdote";

  // Vibe tags are supporting metadata, not a standalone signal: they never
  // satisfy the price-or-note requirement above. Filtered to the allowlist here.
  const vibeTags = cleanVibeTags(raw.vibeTags);

  // Visibility is additive + forgiving: any off-allowlist value (or an omitted
  // field) collapses to the default `public`, so an old client that never sends
  // it behaves exactly as before. Always stamped explicitly so a persisted drop
  // carries its lane.
  const visibility = cleanVisibility(raw.visibility);

  // Wave G1: optional Last Train context from compose. Server re-filters to the
  // same live-kind + leave-by rules as lastTrainComposeFields — never persist a
  // TfL-down guess or a bare decision without a leave-by clock.
  const leaveByIsoRaw =
    typeof raw.leaveByIso === "string" ? raw.leaveByIso.trim() : "";
  const lastTrainDecisionRaw =
    typeof raw.lastTrainDecision === "string" ? raw.lastTrainDecision.trim() : "";
  const leaveByOk =
    leaveByIsoRaw !== "" && !Number.isNaN(Date.parse(leaveByIsoRaw));
  const lastTrainFields =
    leaveByOk && isLiveLastTrainDecision(lastTrainDecisionRaw)
      ? { leaveByIso: leaveByIsoRaw, lastTrainDecision: lastTrainDecisionRaw }
      : {};

  return {
    ok: true,
    value: {
      id: randomUUID(),
      venueId,
      handle,
      drink,
      measure,
      ...(measureLabel ? { measureLabel } : {}),
      priceGbp,
      ...(rating !== undefined ? { rating } : {}),
      passedDownNote: note,
      era: cleanText(raw.era, MAX_ERA),
      ...(vibeTags.length ? { vibeTags } : {}),
      provenance,
      status: "visible",
      visibility,
      createdAt: new Date().toISOString(),
      ...lastTrainFields,
    },
  };
}

// ── In-memory store ──────────────────────────────────────────────────────────
// Process-memory store, resets on restart — right for the prototype demo. Swap
// for the Supabase adapter (lib/pintDropsStore) when keys exist; the
// validation/provenance/moderation logic above is storage-agnostic and unchanged.
const drops = new Map<string, PintDrop[]>();

// Per-key sliding window (in-memory): the fallback for every durable budget.
// It compares before it records, so a refused hit is not appended and a key's
// window never holds more than `limit` stamps however hard it is flooded
// (LIB-S3). A key whose every hit has left its own window is swept at most
// once a minute, so a flood of distinct keys cannot leave one entry per key
// for the life of the instance. Same shape as lib/ingestRateLimit.ts.
const rateWindow = new Map<string, { hits: number[]; windowMs: number }>();
const RATE_LIMIT = 8;
const RATE_WINDOW_MS = 60_000;
let rateSweptAt = 0;

function sweepExpiredRateKeys(now: number): void {
  if (now - rateSweptAt < RATE_WINDOW_MS) return;
  rateSweptAt = now;
  for (const [key, entry] of rateWindow) {
    if (entry.hits.every((t) => now - t >= entry.windowMs)) rateWindow.delete(key);
  }
}

export function isRateLimited(
  handle: string,
  now = Date.now(),
  limit = RATE_LIMIT,
  windowMs = RATE_WINDOW_MS,
): boolean {
  sweepExpiredRateKeys(now);
  const key = handle.toLowerCase();
  const hits = (rateWindow.get(key)?.hits ?? []).filter((t) => now - t < windowMs);
  const limited = hits.length >= limit;
  if (!limited) hits.push(now);
  rateWindow.set(key, { hits, windowMs });
  return limited;
}

/**
 * The round-price budget's name for isRateLimited: a refused charge leaves the
 * window untouched, so a retried refusal does not keep its own window full.
 */
export function consumeRateLimit(
  handle: string,
  now: number,
  limit: number,
  windowMs: number,
): boolean {
  return isRateLimited(handle, now, limit, windowMs);
}

/** Cap applied when the durable limiter is configured but unavailable. */
const DEGRADED_RATE_LIMIT = 3;

/**
 * How long the durable limiter may take before the request stops waiting on it.
 * The check runs in front of every rate-limited route, so a database that hangs
 * rather than errors would otherwise hold every write until the function's own
 * time limit. A timeout is a durable `error`: the caller takes the degraded
 * (or fail-closed) path below, and `rate_limit.fail_open` alerts.
 */
export const RATE_LIMIT_RPC_TIMEOUT_MS = 2_500;

/**
 * Combined limiter used by every rate-limited route: durable (Supabase RPC)
 * when configured, in-memory otherwise.
 *
 * When Supabase is configured but the durable check cannot answer:
 *   • `no-client` → full in-memory `limit` (preview/CI/demo safe)
 *   • `missing-rpc` / `error` (transient outage or schema drift) → degraded
 *     Math.min(limit, 3), or the full `limit` for a `read` caller; or
 *     RATE_LIMIT_STRICT=1 → treat as limited (429) instead of opening wider
 *
 * No Supabase → in-memory at the normal limit (demo unchanged). A real boolean
 * durable verdict is used as-is. `checkRateLimitDurableDetailed` logs the
 * downgrade loudly.
 */
async function takeRateLimit(
  localKey: string,
  durableKey: string,
  limit = RATE_LIMIT,
  windowMs = RATE_WINDOW_MS,
  opts?: { failClosed?: boolean; silent?: boolean; read?: boolean },
  admitted?: (refund: () => Promise<boolean>) => void,
): Promise<boolean> {
  limit = applyE2ERateLimitAllowance(limit);
  const local = (cap: number) => {
    const chargedAt = Date.now();
    const limited = isRateLimited(localKey, chargedAt, cap, windowMs);
    if (!limited) admitted?.(async () => {
      if (Date.now() - chargedAt < windowMs) rateWindow.get(localKey.toLowerCase())?.hits.pop();
      return true;
    });
    return limited;
  };
  if (!isSupabaseConfigured()) {
    // Pure local dev (no Supabase at all): in-memory result even for
    // fail-closed callers, so local dev keeps working.
    return local(limit);
  }

  const { verdict, reason } = await checkRateLimitDurableDetailed(
    durableKey,
    limit,
    windowMs,
    AbortSignal.timeout(RATE_LIMIT_RPC_TIMEOUT_MS), { silent: opts?.failClosed === true && opts.silent === true },
  );
  if (typeof verdict === "boolean") {
    if (!verdict) admitted?.(() => refundRateLimitHit(durableKey));
    return verdict;
  }

  // Supabase IS configured but the durable check could not answer. For
  // cost-sensitive callers (paid LLM spend) fail CLOSED rather than falling
  // back to a scriptable per-instance budget during a misconfig/outage.
  if (opts?.failClosed) return true;

  // Transient outage or missing RPC — tighten (or refuse under STRICT).
  if (reason === "error" || reason === "missing-rpc") {
    if (process.env.RATE_LIMIT_STRICT === "1") return true;
    // Fail-open (degraded): the durable limiter is unreachable, so we drop to a
    // per-instance in-memory budget, tightened to DEGRADED_RATE_LIMIT unless the
    // caller is a read (a shared read key would lock out every client). This is an alertable event — on Vercel each cold-start
    // instance gets a fresh budget, so the effective cap is looser than intended
    // exactly during an outage. No PII: only the reason, mode, and numeric caps.
    const cap = opts?.read ? limit : Math.min(limit, DEGRADED_RATE_LIMIT);
    warnRateLimitFailOpen(reason, "degraded", cap, windowMs);
    return local(cap);
  }

  // no-client / unknown → full in-memory budget (fail-open wide).
  warnRateLimitFailOpen(reason ?? "unknown", "full", limit, windowMs);
  return local(limit);
}

export async function isLimited(
  localKey: string,
  durableKey: string,
  limit = RATE_LIMIT,
  windowMs = RATE_WINDOW_MS,
  opts?: { failClosed?: boolean; silent?: boolean; read?: boolean },
): Promise<boolean> {
  return takeRateLimit(localKey, durableKey, limit, windowMs, opts);
}

export type RateLimitReservation = {
  commit: () => boolean;
  release: () => Promise<boolean>;
};

/** A caller commits immediately before dispatch, or releases an unused unit. */
export async function reserveRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  signal?: AbortSignal,
): Promise<RateLimitReservation | null> {
  if (signal?.aborted) return null;
  let refund: (() => Promise<boolean>) | undefined;
  if (await takeRateLimit(key, key, limit, windowMs, undefined, (release) => { refund = release; })) return null;
  let state: "reserved" | "spent" | "released" = "reserved";
  return {
    commit: () => {
      if (state !== "reserved" || signal?.aborted) return false;
      state = "spent";
      return true;
    },
    release: async () => {
      if (state !== "reserved") return false;
      state = "released";
      try {
        if (refund && await refund()) return true;
      } catch {
        // A failed refund keeps the charge rather than risk widening the cap.
      }
      log("error", "rate_limit.refund_failed");
      return false;
    },
  };
}

/**
 * Emit ONE structured WARN whenever the durable limiter fails open to the
 * in-memory budget. Distinct from the `console.error` in
 * `checkRateLimitDurableDetailed` (which reports *why* the RPC broke): this line
 * records the *decision* — that we opened the budget and to what mode — so an
 * operator can alert on `event:"rate_limit.fail_open"` in the Vercel runtime log
 * drain (ADR 0007: Vercel owns runtime-log evidence). No key, IP, or handle is
 * logged — the shared logger would redact them anyway, but they never reach it.
 */
function warnRateLimitFailOpen(
  reason: string,
  mode: "degraded" | "full",
  effectiveLimit: number,
  windowMs: number,
): void {
  log("warn", "rate_limit.fail_open", { reason, mode, effectiveLimit, windowMs });
}

export function addPintDrop(drop: PintDrop): void {
  drops.set(drop.venueId, [drop, ...(drops.get(drop.venueId) ?? [])]);
}

export function hasCurrentPricedPintDrop(
  venueId: string,
  authorityKey: string,
  since: number,
): boolean {
  return (drops.get(venueId) ?? []).some((drop) =>
    drop.authorityKey === authorityKey
    && typeof drop.priceGbp === "number"
    && Number.isFinite(drop.priceGbp)
    && Date.parse(drop.createdAt) >= since,
  );
}

/**
 * Duplicate guard (feat/price-drops-v2): has this identity already logged a
 * PRICED drop at this venue on the same London calendar day? One priced
 * observation per venue+identity+day keeps the price signal honest — a single
 * actor can't stack ten "£3 pint" rows at one pub to skew its median. Scans the
 * ORGANIC store only (demo seeds are read-only liveliness, never a dedupe
 * subject) and ignores note-only anecdotes (a memory isn't a price observation).
 * The Supabase backend enforces the same rule against its own rows; this is the
 * in-memory mirror, exactly like the report ledger's two-backend pattern.
 */
export function hasPricedDropToday(
  venueId: string,
  handle: string,
  now: Date = new Date(),
): boolean {
  const who = normalizeViewerHandle(handle);
  if (!who) return false;
  const today = londonDayKey(now);
  return (drops.get(venueId) ?? []).some(
    (d) =>
      d.priceGbp !== null &&
      d.status !== "hidden" &&
      normalizeViewerHandle(d.handle) === who &&
      londonDayKey(d.createdAt) === today,
  );
}

/** Public read: newest-first, visible-only. Demo seeds merge in here — the one
 *  read path — so seeded liveliness rides the same pipe as organic drops. */
export function listVisiblePintDrops(venueId: string): PintDrop[] {
  return [
    ...(drops.get(venueId) ?? []).filter((d) => d.status === "visible"),
    ...demoDropsFor(venueId),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Unscoped public read. `cityId` scopes demo seeds (and organic rows by venue
 * id prefix) so Manchester demo drops never noise the London feed/landing.
 * Defaults to London when omitted.
 */
export function listAllVisiblePintDrops(cityId?: CityId | null): PintDrop[] {
  return Array.from(drops.values())
    .flat()
    .filter((d) => d.status === "visible")
    .filter((d) => dropMatchesCityScope(d.venueId, cityId))
    .concat(demoPintDropsForCity(cityId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Every stored drop in every city, any status, with no demo seeds. */
export function listAllStoredPintDrops(): PintDrop[] {
  return Array.from(drops.values()).flat();
}

// ── Visibility gating (issue #29) ────────────────────────────────────────────
// Pure predicates over the (drop, viewer) pair. The STORE applies these after a
// moderation-status filter, so a hidden drop never reaches them. Kept pure +
// exported so they can be unit-tested directly and reused by every read seam.

/** The effective visibility of a drop (old rows / demo seeds → `public`). */
export function visibilityOf(drop: Pick<PintDrop, "visibility">): Visibility {
  return drop.visibility ?? DEFAULT_VISIBILITY;
}

// ViewerContext (the friends-gating requester identity) now lives in the
// browser-safe lib/pintDropShared.ts and is re-exported above.

/**
 * Normalise a handle for viewer-identity + author matching, without importing the
 * profiles module here (lib/pintDrops.ts is the storage-agnostic core and stays
 * dependency-light). Mirrors normalizeHandle: lowercase, strip leading @s, keep
 * [a-z0-9_], cap length. Kept in step with lib/profiles.normalizeHandle. Exported
 * as `normalizeViewerHandle` for the route that builds a ViewerContext.
 */
export function normalizeViewerHandle(raw: string | null | undefined): string {
  return normalizeHandleCore(raw);
}

/** Is the viewer the author of this drop? (Self always sees own drops, in every
 *  lane.) Compares normalised handles — a self-asserted, honest-best-effort
 *  match, not a cryptographic one. */
export function isAuthor(drop: Pick<PintDrop, "handle">, viewer?: ViewerContext): boolean {
  const me = normalizeViewerHandle(viewer?.handle);
  return me !== "" && me === normalizeViewerHandle(drop.handle);
}

/**
 * Friends direction (Social Launch D3 / WP6): a `friends` drop is visible to
 * the author and to MUTUAL follows only. A viewer qualifies when the author's
 * handle is in the viewer's `mutualHandles`. A one-way follower of the author
 * sees nothing friends-only — attaching a face later must not turn stranger
 * follows into "which pub this face is in tonight".
 *
 * Check-ins already use mutuals (`lib/socialFeed.ts`); this aligns pint drops
 * with that definition. `followingHandles` is intentionally unused here (kept
 * for feed ranking only).
 */
export function qualifiesForFriends(
  drop: Pick<PintDrop, "handle">,
  viewer?: ViewerContext,
): boolean {
  const author = normalizeViewerHandle(drop.handle);
  if (!author) return false;
  return Boolean(viewer?.mutualHandles?.has(author));
}

/**
 * Can this viewer see this drop on a PUBLIC surface (feed, map, leaderboard,
 * venue list, permalink)? Applied AFTER the moderation-status filter.
 *
 *   • public     → everyone.
 *   • anonymous  → everyone (the handle is withheld at DTO time, not here).
 *   • friends    → author + mutual follows (qualifiesForFriends).
 *   • legacy     → author ONLY on public surfaces; otherwise the ledger-only
 *                  capability (listLegacyForVenue) surfaces it. Kept out of every
 *                  public signal here.
 */
export function canViewOnPublicSurface(drop: PintDrop, viewer?: ViewerContext): boolean {
  switch (visibilityOf(drop)) {
    case "public":
    case "anonymous":
      return true;
    case "friends":
      return isAuthor(drop, viewer) || qualifiesForFriends(drop, viewer);
    case "legacy":
      return isAuthor(drop, viewer);
    default:
      return true;
  }
}

/**
 * F3 (comments/reactions GET gating): is this drop fit for an UNSCOPED public
 * read — an endpoint that carries NO viewer identity at all (the comments and
 * reactions GETs)? Only a moderation-visible drop in the `public` or
 * `anonymous` lane qualifies. `friends` and `legacy` need a viewer to gate on,
 * and those endpoints have none (true viewer-scoped gating waits for Supabase
 * Auth), so their child content stays server-side rather than leaking to
 * anyone who guesses the drop id. Pure + exported so it is unit-testable and
 * reused by the batched lookup in lib/pintDropLookup.ts.
 */
export function isPubliclyReadableDrop(
  drop: Pick<PintDrop, "status" | "visibility">,
): boolean {
  if (drop.status !== "visible") return false;
  const visibility = visibilityOf(drop as Pick<PintDrop, "visibility">);
  return visibility === "public" || visibility === "anonymous";
}

/**
 * Batched id → drop lookup across the in-memory store (ANY status — a hidden
 * drop must be findable so its children can be gated) plus the demo seeds when
 * demo content is on.
 * One pass over the store regardless of how many ids are asked for, so the
 * comments/reactions visibility gate never does per-id scans.
 */
export function findPintDropsByIds(ids: readonly string[]): Map<string, PintDrop> {
  const wanted = new Set(ids);
  const out = new Map<string, PintDrop>();
  if (wanted.size === 0) return out;
  for (const list of drops.values()) {
    for (const d of list) {
      if (wanted.has(d.id)) out.set(d.id, d);
    }
  }
  // Demo content is opt-in (lib/demoContent.ts), so a seed resolves by id only
  // where the list reads would show it too. Organic rows are never gated here.
  if (demoContentEnabled()) {
    for (const d of demoPintDrops) {
      if (wanted.has(d.id) && !out.has(d.id)) out.set(d.id, d);
    }
  }
  return out;
}

/** The in-memory legacy lane for one venue: legacy drops only, visible-only,
 *  newest-first (the ledger-only capability's memory backing). Author-gating on
 *  the ledger is a surface decision; this returns the venue's legacy drops so the
 *  ledger read can adopt it. Demo seeds are all `public`, so none leak in. */
export function listLegacyPintDropsForVenue(venueId: string): PintDrop[] {
  return (drops.get(venueId) ?? [])
    .filter((d) => d.status === "visible" && visibilityOf(d) === "legacy")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function findDrop(id: string): PintDrop | undefined {
  for (const list of drops.values()) {
    const hit = list.find((d) => d.id === id);
    if (hit) return hit;
  }
  return undefined;
}

// Report-abuse policy (launch PRD): anonymous reports record moderation
// metadata but never count toward hiding. The drop leaves public reads only
// after this many distinct verified accounts report it.
export const REPORT_HIDE_THRESHOLD = 2;

export type PintDropReportIdentity =
  | { kind: "verified_account"; actorHash: string }
  | { kind: "anonymous_ip"; actorHash: string };

// Per-actor report ledger (memory mirror of pint_drop_verified_reports' unique
// (pint_drop_id, actor_hash) - migration 0112): drop id to the set of
// actor keys that already reported it. Include identity kind in the key so an
// anonymous IP report can never consume the same actor key as a verified
// account report. A same-actor duplicate is an idempotent no-op. Anonymous
// reports never advance the verified counter.
const reportedActorsByDrop = new Map<string, Set<string>>();
const verifiedReportCountsByDrop = new Map<string, number>();

export function reportPintDrop(
  id: string,
  reason: string | undefined,
  identity: PintDropReportIdentity,
): boolean {
  const hit = findDrop(id);
  if (!hit) return false;

  const seen = reportedActorsByDrop.get(id) ?? new Set<string>();
  const actorKey = `${identity.kind}:${identity.actorHash}`;
  if (seen.has(actorKey)) return true;
  seen.add(actorKey);
  reportedActorsByDrop.set(id, seen);

  hit.reportedAt = new Date().toISOString();
  if (reason) hit.reportReason = reason;
  // A report reopens only after an actual moderator decision. A threshold
  // auto-hide has no moderatedAt stamp, so keep it hidden until a moderator
  // explicitly reviews it. This prevents anonymous reports from undoing the
  // verified-account threshold.
  if (hit.moderatedAt) {
    hit.moderatedAt = undefined;
    hit.moderatorNote = undefined;
  }
  if (identity.kind === "anonymous_ip") return true;

  const verifiedCount = (verifiedReportCountsByDrop.get(id) ?? 0) + 1;
  verifiedReportCountsByDrop.set(id, verifiedCount);
  if (verifiedCount >= REPORT_HIDE_THRESHOLD) hit.status = "hidden";
  return true;
}

/**
 * Return the in-memory count that may advance automatic Pint Drop hiding.
 * Legacy `reportCount` values stay on the drop as moderation history and are
 * never used as this counter's starting value.
 */
export function verifiedPintDropReportCount(id: string): number | undefined {
  return verifiedReportCountsByDrop.get(id);
}

/** Moderator read: every drop in a status, across venues, newest-first. */
export function listByStatus(status: PintDropStatus): PintDrop[] {
  return Array.from(drops.values())
    .flat()
    .filter((d) => d.status === status)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Moderator review queue for visible rows reported by an anonymous actor.
 * Anonymous reports never advance the verified-only hide counter, so these
 * rows need an explicit human lane instead of being mistaken for ordinary
 * public reads. Reporter identity stays in the server-side report ledger. */
export function listReportedPintDrops(): PintDrop[] {
  return Array.from(drops.values())
    .flat()
    .filter((d) => d.status === "visible" && Boolean(d.reportedAt) && !d.moderatedAt)
    .sort((a, b) =>
      (b.reportedAt ?? b.createdAt).localeCompare(a.reportedAt ?? a.createdAt),
    );
}

/**
 * Record a minted confirmation against one drop. The in-memory mirror of the
 * durable write in lib/pintDropsStore.ts, and idempotent in the same way: a
 * drop that already carries a LIVE confirmation keeps the one it has, so a
 * replayed pass cannot move the day a trust pill prints. A confirmation with
 * an invalid or future date is replaceable.
 *
 * True means this call WROTE. An unknown id and a drop that kept a live
 * confirmation both answer false, because both mean the same thing to the
 * caller: nothing here changed.
 */
export function confirmPintDrop(
  id: string,
  confirmation: PintDropConfirmation,
  now: number = Date.now(),
): boolean {
  const hit = findDrop(id);
  if (!hit) return false;
  if (confirmationIsLive(hit.confirmation, now)) return false;
  hit.confirmation = confirmation;
  return true;
}

/**
 * The bill check found this drop's price on its bill (lib/billCheck.server.ts),
 * so its evidence moves from `unchecked` to `receipt`. Only an organic priced
 * drop that is still `unchecked` moves: a demo seed, a note and a drop already
 * billed all answer false, because nothing here changed.
 */
export function grantPintDropReceipt(id: string): boolean {
  const hit = findDrop(id);
  if (!hit || typeof hit.priceGbp !== "number") return false;
  if (hit.priceEvidence !== "unchecked") return false;
  hit.priceEvidence = "receipt";
  return true;
}

/** Moderator lane: visible drops carrying a confirmation, newest confirmation
 *  first. The queue records confirmations even when their dates cannot stand. */
export function listConfirmedPintDrops(): PintDrop[] {
  return Array.from(drops.values())
    .flat()
    .filter((d) => d.status === "visible" && Boolean(d.confirmation))
    .sort((a, b) =>
      (b.confirmation?.confirmedAt ?? b.createdAt).localeCompare(
        a.confirmation?.confirmedAt ?? a.createdAt,
      ),
    );
}

/** Moderator action: return a drop to visible, stamp the review time and settle its reports. */
export function restorePintDrop(id: string, note?: string): boolean {
  const hit = findDrop(id);
  if (!hit) return false;
  hit.status = "visible";
  verifiedReportCountsByDrop.set(id, 0);
  hit.moderatedAt = new Date().toISOString();
  if (note) hit.moderatorNote = note;
  return true;
}

/** Moderator action: leave hidden and record the reversible decision. */
export function keepHiddenPintDrop(id: string, note?: string): boolean {
  const hit = findDrop(id);
  if (!hit) return false;
  hit.status = "hidden";
  hit.moderatedAt = new Date().toISOString();
  if (note) hit.moderatorNote = note;
  return true;
}

// Test-only: reset process state between cases.
export function __resetPintDrops(): void {
  drops.clear();
  rateWindow.clear();
  reportedActorsByDrop.clear();
  verifiedReportCountsByDrop.clear();
}
