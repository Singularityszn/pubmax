import type { OutOpenPlan } from "@/lib/out";
import type { OutSourceCredit } from "@/lib/out/attribution";
import type { OutVenueMatchStatus } from "@/lib/out/venueMatch";
import type { WhatsOnRow } from "@/lib/whatsOn";

/** Each kind has its own limit, so a busy night of gigs cannot push out its one quiz. */
export const MAX_OUT_EVENTS = 100;
export const MAX_OUT_NIGHT_EVENTS = 200;
export const OUT_UNMATCHED_PLACES_SHOWN = 6;
export const OUT_DAYS = ["today", "tomorrow", "weekend"] as const;
/** One night by its London service date, YYYY-MM-DD. */
export type OutDate = `${number}-${number}-${number}`;
export type OutDay = (typeof OUT_DAYS)[number] | OutDate;

export type OutQuery = {
  city: string;
  day: OutDay;
  audience?: "vibes";
  /** Keeps the listings nearest to this rough point. Only a chosen night has this. */
  near?: { lat: number; lng: number };
};

/**
 * What a public caller is told about one lane.
 *
 * `status` is the reader-visible fact and the whole of it. The upstream error
 * text stays in the server log because this response is visible without an account.
 */
type OutProviderStatus = "ready" | "degraded" | "not-configured";

export type OutProviderReport = {
  name: string;
  configured: boolean;
  rows: number;
  status: OutProviderStatus;
};

/**
 * A lane that was never ASKED cannot produce a ready answer, and a missing key
 * is never an empty-market claim - so "not-configured" is a body status of its
 * own, weaker than degraded (which means we looked and could not see).
 */
export type OutStatus = "ready" | "degraded" | "not-configured";
type OutOpenPlansStatus = "ready" | "degraded" | "preview";

export type OutResponse = {
  /**
   * The WHOLE answer's health: the listings lane and the open-plans read
   * together. For credential-free requests, it helps decide how long the edge
   * may keep this body. A failed open-plans read belongs in it.
   */
  status: OutStatus;
  /**
   * The LISTINGS lane's own health, untouched by the open-plans read.
   *
   * A surface that shows listings and no open plans asks THIS one: with the
   * plans RPC unavailable, the top-level status is degraded while both event
   * providers read fine, and "Couldn't check some events." over a
   * complete list is a claim about a read that ran.
   */
  listingsStatus: OutStatus;
  /** Why the LISTINGS lane is degraded, in words a reader can act on. */
  listingsReason?: string;
  events: WhatsOnRow[];
  /** A limit left some listings out. */
  more?: true;
  /** Source ids of stored listings that a live read says are off. */
  withdrawn?: string[];
  openPlans: OutOpenPlan[] | null;
  openPlansStatus?: OutOpenPlansStatus;
  attribution: OutSourceCredit[];
  observedAt: Record<string, string>;
  providers: OutProviderReport[];
  /** Number of window-filtered rows without a venueId, before the serve cap. */
  unmatchedCount?: number;
  unmatchedPlaces?: string[];
  /** Number of distinct unmatched place names, before the serve cap. */
  unmatchedPlaceCount?: number;
  unmatchedSources?: string[];
  /** Why a degraded answer is degraded, in words a reader can act on. */
  reason?: string;
  /**
   * Whether the request-time venue match RAN over these rows.
   *
   * `unavailable` means the slim index could not be read, so a row with no
   * venueId may well be at a listed pub; the surface words that apart from
   * "not listed yet". Absent on a body from before the field, which was
   * served by a lane that matched nothing and claimed nothing.
   */
  venueMatch: OutVenueMatchStatus;
};
