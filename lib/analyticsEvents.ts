// The self-owned analytics event set (Wave D · D0). One registry, shared by the
// client beacon (lib/analytics.ts) and the ingest route (app/api/events), so
// both agree on which events exist and which props each may carry.
//
// Privacy-first by construction: no account identifiers and no free text.
// PostHog receives only this sanitized contract, with a stable pseudonymous id
// available solely after analytics consent. Every event is a fixed name and
// its props are a small allow-list of low-cardinality primitives — anything
// else is dropped before it can leave the device or land in the log. This keeps
// the "measurement spine" the other waves draw their success signals from
// honest and PII-free even as new events are added.

import { CONTRIBUTION_GATE_STATUSES } from "@/lib/contributionGateStatus";
import { OFFER_ACTIONS, OFFER_TYPES } from "@/lib/offerSignals";
import { findPosterCode } from "@/lib/posterCodes";
import { isPosterMedium } from "@/lib/posterLanding";
import { NIGHT_AREA_SLUGS } from "@/lib/nightAreaSlugs";
import { CREW_ARRIVED_BANDS } from "@/lib/crew";
import { boroughCode } from "@/lib/londonBoroughCode";
import { LONDON_BOROUGH_NAMES } from "@/lib/londonBoroughNames.mjs";
import { RSVP_STATUSES } from "@/lib/planInvite";
import { REACTION_KEYS } from "@/lib/reactions";
import type { DrinkCategory } from "@/lib/drinks";

/**
 * Allowed prop keys per event. An empty list means the event carries no props.
 *
 * EVERY NAME IN HERE HAS AN EMITTER, AND `__tests__/analyticsEmitterFence.ts`
 * is what says so. Eighteen did not: `cmdk_open`, `drop_logged`, the five
 * district names, the three open-plan names, both `claim_*` steps and the
 * rest, all registered and sent by nothing. The defence for keeping them was
 * that the sanitizer must know an event's shape before its first event
 * arrives, which is a promise about a surface that is COMING; for a surface
 * that was cancelled, was never built, or lost its emitter, the registry row
 * is a tile that reads zero for ever and a reader who cannot tell that zero
 * from a real one. They are deleted, and the fence means a name and its
 * emitter now land in the same commit - the rule the six loop moments already
 * followed.
 */
export const ANALYTICS_EVENTS = {
  pub_comparison_viewed: [],
  pub_comparison_ready: [],
  pub_comparison_guest_result_viewed: [],
  pub_comparison_incomplete: [],
  pub_comparison_map_requested: [],
  pub_comparison_share_requested: [],
  pub_comparison_links_copied: [],
  pub_comparison_poll_requested: [],
  pub_comparison_poll_sent: [],
  badge_tap: [],
  lane_card_tap: ["dealLane"],
  lane_to_plan: ["source", "stops"],
  night_mode_active: [],
  booking_click: ["tier"],
  // The daily landing template supplies context. Keep destinations and pub IDs out.
  guide_pub_clicked: [],
  pub_map_clicked: [],
  pub_price_list_clicked: [],
  pub_menu_clicked: [],
  pub_directions_clicked: [],
  pub_plan_clicked: [],
  plan_sign_in_shown: [],
  plan_pub_loaded: [],
  plan_pub_added: [],
  plan_pub_load_failed: [],
  table_request_sent: ["source", "outcome"],
  offer_interaction: ["offerType", "offerAction"],
  whats_on_filter: [],
  // Wave F · F3 — concierge-as-map-home
  concierge_ask: [],
  concierge_result_tap: [],
  tour_complete: ["completed"],
  plan_created: ["count"],
  night_description_submitted: ["area", "daypart"],
  planned_night_action: ["type"],
  pub_pal_summoned: ["surface"],
  // The Pal's own loop, so "do people use the Pal?" has an answer beyond the
  // summon tap. No props on purpose: the closed name is the whole signal. No
  // venue, no area, no stamp count (a stamp is a mark, not a score) and no
  // route, each of which narrows toward one drinker's night.
  //   pal_quest_asked     the Pal asked today's price quest on /near
  //   pal_quest_stamped   an answer landed today's stamp in the passport
  //   pal_passport_viewed a passport with at least one stamp was opened on /pal
  //   pal_lead_started    the Pal began walking the way chosen to the next stop
  pal_quest_asked: [],
  pal_quest_stamped: [],
  pal_passport_viewed: [],
  pal_lead_started: [],
  discovery_viewed: ["surface", "daypart"],
  plan_invite_sent: ["channel"],
  plan_invite_opened: ["source"],
  // Trusted pint-to-crew handoff. Every prop is fixed-schema and low-cardinality;
  // required-field validation below rejects the whole event on mismatch.
  near_answer_ready: ["source", "resultBand"],
  near_venue_opened: ["source", "positionBand"],
  near_mode_switched: ["mode"],
  desk_answer_served: ["outcome"],
  venue_accepted: ["source", "hasArea", "hasDate", "hasProvenance"],
  planning_handoff_opened: ["from", "to"],
  pub_list_import_started: ["input_kind"],
  pub_list_import_matched: ["count_matched", "count_ambiguous", "count_unmatched"],
  pub_list_import_routed: ["stops"],
  map_search_no_results: [],
  map_area_switched: [],
  map_search_jump: [],
  tonight_result_opened: ["kind", "localityBasis"],
  crew_committed: ["source", "participants", "routeReady"],
  // No props on purpose: a crew id, a capacity or a meeting pub would narrow
  // toward one night and one person. lib/hostLoopAnalytics.ts owns eligibility.
  open_crawl_opened: [],
  crew_join_requested: [],
  crew_join_accepted: [],
  // A band avoids sending an exact roster size or a per-plan key.
  // docs/analytics/METRICS.md section 3.3 owns the counting rules and limits.
  crew_arrived: ["guestsArrived"],
  account_claimed: ["source"],
  social_account_connected: ["provider", "connectionType"],
  // PostHog wizard adoption. Auth state and successful writes carry no account,
  // contact, handle, area, or response data. Provider is a fixed button enum.
  sign_in_initiated: ["provider"],
  user_signed_up: [],
  user_signed_in: [],
  user_signed_out: [],
  plan_started: ["account"],
  plan_one_tap: ["outcome"],
  stop_added: ["surface"],
  crawl_locked: ["stops"],
  route_opened: ["surface"],
  pub_viewed: ["layer", "demandArea", "pinBand", "offerType"],
  voice_ended: ["reason"],
  content_shared: ["channel", "surface"],
  error_shown: ["surface", "kind"],
  message_attach_selected: ["kind"],
  // A device hopped between two accounts it already holds. No props at all: an
  // account id or a handle here would name a person, and which accounts share a
  // device is the most identifying pair this app could record.
  account_switched: [],
  check_in_created: [],
  night_moment_saved: ["kind", "visibility"],
  night_memory_created: ["source"],
  night_story_published: ["contributors", "moments"],
  // Recap page (Cycle 9). Sharing is a return-loop signal; the gate event marks
  // a crew stepping toward the consent flow, never a publish itself.
  recap_shared: ["channel", "planId"],
  recap_share_gate_opened: ["planId"],
  next_night_committed: ["windowDays", "source"],
  draft_recovered: ["kind", "surface"],
  // Wave A
  tonight_screen_view: [],
  tonight_filter_select: ["kind"],
  out_filter_select: ["kind"],
  // Vibe layer (docs/VIBE_LAYER_SPEC_2026-07-19.md): which mood chip was
  // pressed. The vibe id only — never free text, never location.
  tonight_vibe_select: ["vibe"],
  // Plan-page crew vibe vote (share-loop tally). Same contract: chip id only.
  plan_vibe_vote: ["vibe"],
  event_chip_view: ["kind"],
  // Wave D — sharing is a return-loop signal; alcohol quantity is never
  // represented as progression telemetry.
  poster_shared: ["surface"],
  // A drinker landed on /near from a printed QR (/get/<code> or /?src=poster).
  // `medium` is poster or beermat. `code` is sent only when it is a minted code
  // in lib/posterCodes.json, so it names a print run and never free text.
  poster_landing: ["medium", "code"],
  // Metrics funnel (Wave M) — nights planned/week reuses plan_created (create)
  // and crew_committed (join, source: "shared-plan") from R3/Wave F above; see
  // docs/METRICS_FUNNEL.md for the full computation. The events below are new.
  //
  // Invites per planner — invite_created (host mints a link) and
  // invite_redeemed (a guest actually unlocks collaboration on it) share the
  // invite's own row id, which is an opaque, non-secret database identifier
  // (never the raw invite token/capability) — safe to join on for k-factor.
  invite_created: ["inviteId"],
  invite_redeemed: ["inviteId"],
  // A2HS installs — beforeinstallprompt eligibility, the appinstalled
  // completion event (Android/Chrome), and standalone display-mode at launch
  // as the iOS-compatible proxy for "already installed". No props: every event
  // already carries `platform` (web, ios or android) from trackEvent, so a
  // prop of the same name would give one key two meanings.
  pwa_install_prompt_available: [],
  pwa_install_completed: [],
  pwa_standalone_launch: [],
  // Wave 0.5 loop metrics. These names describe confirmed product outcomes,
  // not page views. Props stay deliberately coarse: no Plan/Memory/Story ids,
  // user content, locations, coordinates, or elapsed-time fingerprints.
  plan_generated: ["stops", "grounded", "account"],
  plan_draft_saved: ["stops", "grounded", "anchored", "routeReady", "source"],
  plan_accepted: ["stops", "grounded", "anchored", "routeReady", "source"],
  plan_saved: ["stops", "grounded", "resumed"],
  // The night ended, how it ended, and whether it was a CREW night.
  //
  // `crewNight` closes the one gap docs/analytics/METRICS.md named (§2.2):
  // without it a solo night that reaches its last stop reports exactly what a
  // night of six reports, so "crew nights completed" could not be stated as a
  // number at all. It is the smallest close there is - one low-cardinality
  // boolean, no plan id and no per-plan key, because either of those would
  // link two devices to one night, which is the identity join ADR 0009 rules
  // out. The value is minted SERVER-side on the completion receipt
  // (`completionLoopEventTokens`), where the roster is a fact rather than a
  // claim a browser makes, and it reads the same
  // `CREW_NIGHT_MIN_PARTICIPANTS` threshold `crew_committed` is minted on, so
  // the two halves of the ratio cannot mean different things.
  //
  // It is OPTIONAL rather than required on purpose: a completion receipt
  // minted before this shipped carries `ending` alone, and rejecting those
  // would turn a rollout into a hole in the series.
  plan_completed: ["ending", "crewNight"],
  memory_reviewed: ["source"],
  story_published: ["visibility", "contributors", "moments"],
  // Community-price contribution funnel. The whole point is the ratio
  // price_submitted / price_submit_viewed, so `viewed` is emitted once per
  // venue-sheet open from the account-independent entry panel and gives that
  // ratio its denominator. Category, source and failure reason are closed
  // enums. No venue, price or free text is sent.
  price_submit_viewed: ["category", "source"],
  price_submit_opened: ["category", "source", "step"],
  price_submitted: ["category", "source"],
  price_submit_failed: ["category", "reason", "source"],
  // What the drinker's own confirmed submission turned out to be worth, read
  // back off the same response the receipt is drawn from. `outcome` is the
  // existing three-value mission vocabulary: `trusted` (this tap corroborated
  // the figure, so the map may paint it), `needs_check` (in window, still one
  // voice), `logged` (kept on the pub's page, no map reach claimed). It fires
  // beside every confirmed price_submitted, not only inside a mission, because
  // the corroboration rate is a ratio and mission_submitted gives it a
  // denominator of missions rather than of submissions.
  price_submit_outcome: ["category", "outcome", "source"],
  pub_price_sign_in_started: [],
  pub_price_selected: [],
  pub_price_attempted: [],
  pint_drop_price_opened: [],
  pint_drop_price_selected: [],
  pint_drop_price_sign_in_clicked: [],
  pint_drop_price_restored: [],
  pint_drop_price_attempted: [],
  // A successful full Pint Drop that includes a stored price. Note-only
  // Moments use night_moment_saved and do not enter the price contribution count.
  pint_drop_price_submitted: [],
  price_impact_opened: [],
  contribution_gate: ["step"],
  // Price evidence missions. Surface, reason, optional category, and
  // submit outcome only. No venue, handle, price, or coordinates.
  mission_viewed: ["surface", "reason", "category"],
  mission_opened: ["surface", "reason", "category"],
  mission_dismissed: ["surface", "reason", "category"],
  mission_submitted: ["surface", "reason", "category", "outcome"],
  mission_newly_trusted: ["surface", "reason", "category", "outcome"],
  mission_impact_opened: ["surface"],
  // The press-arrival funnel counts views, area taps and map reaches.
  // It keeps no persistent first/repeat visitor marker.
  pint_index_viewed: ["surface"],
  pint_index_area_opened: ["surface", "area"],
  pint_index_map_reached: [],
  // One roll-up event gives Reach a stable denominator in PostHog. Only the
  // explicit loop actions below qualify; route generation, claim steps, and
  // passive opens never do.
  meaningful_core_action: ["action"],
  // Invite loop (a Plan's public /invite/[token] page). Consent-gated, same
  // treatment as the press-arrival and price funnels above: fixed enums and
  // booleans only. No planId, inviteId, guest display name, or invite token
  // ever rides in these props - see docs/METRICS_FUNNEL.md §7 for why the
  // link-copy/rotate events carry no plan identifier at all.
  plan_shortlist_created: [],
  plan_shortlist_guest_previewed: [],
  plan_shortlist_auth_requested: [],
  plan_shortlist_shared: ["channel"],
  plan_shortlist_invite_opened: [],
  plan_shortlist_vote_submitted: [],
  plan_shortlist_confirmed: [],
  plan_invite_link_copied: [],
  plan_invite_link_rotated: [],
  invite_page_viewed: ["hasRsvps"],
  invite_rsvp_submitted: ["status", "isUpdate"],
  invite_reaction_toggled: ["reaction", "active"],
  invite_map_opened: [],
  // "Out tonight" beacon (You page toggle). No handle and no area ever ride in
  // these props - only that a crew-only beacon was switched on or off.
  out_tonight_beacon_on: [],
  out_tonight_beacon_off: [],
  // Landing Wave 0 acquisition CTAs. Closed target enum only — never free text.
  landing_cta_clicked: ["target"],
  // Release metric denominator's middle step (docs/analytics/TRACKING_PLAN.md).
  // A venue sheet opened on the Map. `layer` is the two-value pub-layer enum
  // from AGENTS.md's "Two pub layers": the curated venue index, or the UK base
  // OpenStreetMap layer. It is the whole payload on purpose - a venue id, a
  // name, a kind or a coordinate would name the PLACE a stranger opened, and
  // the funnel only ever asks whether a sheet was reached at all.
  venue_sheet_opened: ["layer"],
  // Wanted Wave A — paste → save → fulfil. Closed enums only; never venue
  // names, raw paste text, or source URLs.
  wanted_created: ["venueKind", "hasSourceUrl"],
  wanted_fulfilled: ["venueKind"],
  wanted_promoted: [],
  // A claim landed inside the first hundred and was granted a founding number.
  // It carries NO props on purpose: the number itself is unique to one account,
  // so sending it would put an account identifier in the analytics payload this
  // registry exists to keep out, and even a coarse band narrows the same way.
  // The count of these events is the whole signal.
  founding_grant: [],
  // The share-link add surface (/add/<handle>). Growth's own funnel: the link
  // was opened, a door was taken, an add landed. `surface` and `outcome` are
  // closed enums and nothing else rides here - never the handle on the link,
  // which names one person on both ends of it.
  add_link_viewed: ["surface"],
  add_link_signup_started: ["surface", "outcome"],
  add_link_added: ["surface", "outcome"],
  // Crowd occupancy (R-011). Level and surface only - never a venue id,
  // handle, or coordinate. `state` is the derived now-read, not a stored trust.
  occupancy_reported: ["level", "surface"],
  occupancy_read: ["state"],
  // Out listing card. Closed source enum only - never an event id, venue id,
  // or coordinate.
  out_card_opened: ["source"],
  // Creator-list acquisition loop. Counts alone answer whether public lists
  // reach their detail and Map handoffs. Handles, list names and venue ids are
  // deliberately absent because each can identify a person or place.
  creator_list_viewed: [],
  creator_list_map_opened: [],
  creator_list_plan_started: [],
  creator_list_followed: [],
  // The four loop moments #252 named and nothing sent (docs/split of #252,
  // 5 September 2026). Their names come from docs/API_CONTRACTS_THE_LOCAL.md
  // section 8's "#252 mandated names" list: section 12.3 resolved that the
  // SHIPPED vocabulary wins where an event already emits, and these six never
  // emitted, so there is no shipped name to keep and #252's own names stand.
  //
  // The end of a night. `late_food_viewed` is the denominator (the food ending
  // was offered and its shortlist shown) and `late_food_added` the numerator (a
  // terminal was taken as the ending). Props stay at the registry's bar: a
  // result BAND rather than a count of what was near somebody, and the hours
  // confidence the surface already prints - never a terminal id, a name, an
  // area, a coordinate, or the walking detour, each of which narrows toward
  // where one drinker stood at closing time.
  late_food_viewed: ["resultBand"],
  late_food_added: ["confidence"],
  // The morning brief (/today). `briefing_viewed` is the surface impression,
  // with two booleans: whether a Night Profile or progressive intake shaped it,
  // and whether the reader's own briefing mutes filtered a pick out. Neither
  // says WHICH area or topic is muted, because a mute list is a small set that
  // names a person's own patch. `briefing_opened` carries no props at all: it
  // fires only on an arrival from the daily-brief notification itself
  // (lib/briefingArrival.ts), so the closed name is the whole signal.
  briefing_viewed: ["personalized", "muted"],
  briefing_opened: [],
  // A Pub Pal voice session really connected. No props on purpose: a session
  // has no describable content that is not either the reader's own speech or a
  // duration, and this registry carries neither (section 7 of the tracking
  // plan). The count is the whole signal.
  voice_started: [],
  // A published recap was read. Its own visibility only, so the question "does
  // an unlisted link travel" is answerable without a story id, a title, a
  // handle, or a venue. The PRIVATE crew recap at /plan/[id]/recap is NOT this
  // event: `memory_reviewed` already owns that moment, and two names for one
  // read would double every recap figure.
  recap_viewed: ["visibility"],
} as const;

export type AnalyticsEventName = keyof typeof ANALYTICS_EVENTS;

const PLANNING_SOURCES = [
  "near",
  "map-search",
  "tonight",
  "pal",
  "direct-plan",
  "mobile-route-preview",
] as const;
export type PlanningSource = (typeof PLANNING_SOURCES)[number];

const ACCEPTANCE_SOURCES = ["near", "map-search", "tonight", "pal"] as const;

const HANDOFF_SOURCES = [
  "near",
  "map-search",
  "tonight",
  "pal",
  "mobile-route-preview",
] as const;

const TONIGHT_LOCALITY_BASES = [
  "live-location",
  "remembered-patch",
  "remembered-borough",
  "london-default",
] as const;
export type TonightLocalityBasis = (typeof TONIGHT_LOCALITY_BASES)[number];

const NEAR_ANSWER_SOURCES = [
  "location",
  "remembered-area",
  "picked-area",
  "default-area",
] as const;
export type NearAnswerSource = (typeof NEAR_ANSWER_SOURCES)[number];

/**
 * The drink taxonomy as the price funnel may report it. Spelled out here rather
 * than imported as a value so the registry keeps its zero-runtime-dependency
 * shape (it is loaded by both the beacon and the ingest route); the constraint
 * on `completeDrinkTaxonomy` makes a drift from lib/drinks.ts in either
 * direction - an unknown value or a missing category - a type error rather
 * than a silent mismatch.
 */
function completeDrinkTaxonomy<const T extends readonly DrinkCategory[]>(
  categories: T & ([DrinkCategory] extends [T[number]] ? unknown : never),
): T {
  return categories;
}

const PRICE_SUBMIT_CATEGORIES = completeDrinkTaxonomy([
  "beer", "wine", "whisky", "gin", "vodka", "rum", "cocktail", "shot",
  "alcohol-free", "soft-drink", "coffee", "other",
]);
const PRICE_ENTRY_STEPS = ["editor", "mission", "sign_in_required"] as const;
const PRICE_SUBMIT_SOURCES = ["pub", "food_place"] as const;

/**
 * Why a submission did not land. `invalid` is the client-side envelope check
 * (the same validator the route runs), `rejected` a non-2xx answer from the
 * route, `offline` a transport failure. Deliberately three coarse buckets - the
 * error sentence the drinker sees is free text and never leaves the device.
 */
const PRICE_SUBMIT_FAILURE_REASONS = ["invalid", "rejected", "offline"] as const;
export type PriceSubmitFailureReason = (typeof PRICE_SUBMIT_FAILURE_REASONS)[number];

const MISSION_SURFACES = ["near", "map", "profile"] as const;
export type MissionSurface = (typeof MISSION_SURFACES)[number];

const MISSION_REASONS = ["provisional", "stale", "missing"] as const;

const MISSION_OUTCOMES = ["logged", "trusted", "needs_check"] as const;

/**
 * Which Pint Index page the arrival happened on: the live index, or one of its
 * dated monthly editions. Kept apart because a press link to a frozen edition
 * and a link to the live page convert differently, and we want to know which.
 */
const PINT_INDEX_SURFACES = ["index", "archive"] as const;
export type PintIndexSurface = (typeof PINT_INDEX_SURFACES)[number];

/** Landing hero / final CTA destinations (docs/plans/LANDING_ACQUISITION.md W6). */
const LANDING_CTA_TARGETS = [
  "map",
  "near",
  "plan",
  "pal",
  "tonight",
  "receipt",
  "today",
] as const;
export type LandingCtaTarget = (typeof LANDING_CTA_TARGETS)[number];

/**
 * Which of the two pub layers a Map venue sheet was about (AGENTS.md, "Two pub
 * layers, and only one of them is the product"): the curated venue index, or
 * the UK-wide OpenStreetMap base layer. Both values already sit in the shared
 * string allow-list below, because the Wanted lane names its venue kinds the
 * same way.
 */
const VENUE_SHEET_LAYERS = ["curated", "uk_base"] as const;
export type VenueSheetLayer = (typeof VENUE_SHEET_LAYERS)[number];

const STOP_ADDED_SURFACES = ["map", "plan", "round"] as const;
const ROUTE_OPENED_SURFACES = ["map", "plan"] as const;
/**
 * Event meaning: docs/analytics/TRACKING_PLAN.md, `plan_one_tap`.
 */
const PLAN_ONE_TAP_OUTCOMES = ["remembered", "located", "no-location", "out-of-range", "starter"] as const;
const VOICE_END_REASONS = ["user", "background", "disconnect", "cap", "error"] as const;
export type VoiceEndReason = (typeof VOICE_END_REASONS)[number];
// `message` is a summon sent as in-app direct messages.
const CONTENT_SHARE_CHANNELS = ["copy", "native", "whatsapp", "x", "sms", "instagram", "tiktok", "message"] as const;
export type ContentShareChannel = (typeof CONTENT_SHARE_CHANNELS)[number];
const CONTENT_SHARE_SURFACES = [
  "plan", "recap", "poster", "tonight", "pint", "receipt", "been", "year", "other",
  "summon", "venue", "noise", "guide", "crew", "add_link", "bingo", "round",
] as const;
export type ContentShareSurface = (typeof CONTENT_SHARE_SURFACES)[number];
const ERROR_SHOWN_SURFACES = [
  "landing", "home", "map", "tonight", "plan", "you", "pal", "recap", "near", "other",
] as const;
const ERROR_SHOWN_KINDS = ["network", "auth", "validation", "server", "unknown"] as const;

// A completed table request: where the ask began (a Pal answer's handoff or
// the venue sheet's own button) and how it ended (PUBMAXX emailed the pub, or
// the reader was handed the pub's own contact). Never the venue, the size, or
// a name.
const TABLE_REQUEST_SOURCES = ["pal", "sheet"] as const;
const TABLE_REQUEST_OUTCOMES = ["sent", "not_sent"] as const;

/**
 * How many reviewed late-food terminals the food-ending shortlist held.
 *
 * A crawl ending offers a SHORTLIST, not a directory: `MAX_LATE_FOOD_HANDOFFS`
 * in lib/lateFood.ts caps a served list at three, so these two bands are the
 * whole honest vocabulary and a third would register a value nothing can send.
 * Both strings already sit in the shared allow-list below, because the Near
 * lane bands its own result count the same way.
 */
export const LATE_FOOD_RESULT_BANDS = ["0", "1-3"] as const;
export type LateFoodResultBand = (typeof LATE_FOOD_RESULT_BANDS)[number];

/**
 * The hours confidence of the terminal a night ended on. It mirrors
 * `LateFoodConfidence` (lib/lateFood.ts), spelled out here rather than imported
 * so the registry keeps its zero-runtime-dependency shape - the same treatment
 * the drink taxonomy gets above. A food ending is the one place this app hands
 * a reader an opening time it did not observe tonight, so whether the chosen
 * option was a confident read is the question worth counting.
 */
export const LATE_FOOD_CONFIDENCES = ["high", "medium", "low"] as const;
export type LateFoodAnalyticsConfidence = (typeof LATE_FOOD_CONFIDENCES)[number];

/**
 * Which recap a reader opened. Only the PUBLISHED recap reports here, so the
 * vocabulary is the story's own visibility (the same two values
 * `story_published` carries) rather than a second word for the same fact.
 */
export const RECAP_VISIBILITIES = ["public", "unlisted"] as const;
export type RecapVisibility = (typeof RECAP_VISIBILITIES)[number];

/** The closed set of area codes a Pint Index arrival tap may report. */
const PINT_INDEX_AREA_CODES = LONDON_BOROUGH_NAMES.map(boroughCode);

/**
 * The four loop moments #252 named, as the six registry entries they became
 * (section 5.10 of docs/analytics/TRACKING_PLAN.md). Written down HERE rather
 * than restated per surface, because the rule below is about the whole set.
 */
export const LOOP_MOMENT_EVENTS = [
  "late_food_viewed",
  "late_food_added",
  "briefing_viewed",
  "briefing_opened",
  "voice_started",
  "recap_viewed",
] as const satisfies readonly AnalyticsEventName[];

export type LoopMomentEvent = (typeof LOOP_MOMENT_EVENTS)[number];

/**
 * NONE of the six loop moments is a Weekly Meaningful core action, and the type
 * below is what says so: the roll-up is narrowed to the event names that are
 * NOT loop moments, so folding one in is a compile error rather than a silent
 * change to the denominator every loop ratio is read against.
 *
 * Five of the six are IMPRESSIONS, and this roll-up counts value TAKEN rather
 * than a surface seen. The sixth, `late_food_added`, is a real action, and the
 * night it belongs to is already counted: the ending save that reports it is
 * the same POST that mints `plan_completed`, whose receipt is what puts that
 * night in the roll-up (components/night/NightModeCard.tsx). Adding the food
 * ending beside it would count one night twice.
 */
export const WEEKLY_MEANINGFUL_CORE_ACTIONS = [
  "plan_accepted",
  "plan_saved",
  "plan_completed",
  "memory_reviewed",
  "story_published",
] as const satisfies readonly Exclude<AnalyticsEventName, LoopMomentEvent>[];

export type WeeklyMeaningfulCoreAction = (typeof WEEKLY_MEANINGFUL_CORE_ACTIONS)[number];

export type AnalyticsProps = Record<string, string | number | boolean>;

/** A validated, ready-to-send event. */
export type AnalyticsEvent = {
  name: AnalyticsEventName;
  props: AnalyticsProps;
};

const MAX_STRING_LEN = 40;

// The gate's own vocabulary, never a second copy of it: a step this registry
// did not know about is dropped by the sanitiser, so a refusal the product
// really shows would report as nothing at all.
const CONTRIBUTION_GATE_STEPS = CONTRIBUTION_GATE_STATUSES;

const SAFE_STRING_VALUES = new Set([
  "pasted_text",
  // fixed product surfaces and provenance
  "landing", "home", "map", "tonight", "tomorrow", "weekend", "plan", "you", "pal", "borough", "city", "crawl", "recap", "pub", "food_place",
  "moment", "price",
  "shared-plan", "plan-link", "crew-reinvite", "completed_plan",
  "near", "map-search", "direct-plan", "mobile-route-preview",
  "location", "remembered-area", "picked-area", "default-area", "0", "1", "1-3", "2-3", "4+",
  "pint", "desk", "answer", "thin",
  "live-location", "remembered-patch", "remembered-borough", "london-default", "other",
  "tonight-lane", "tonight-vibes", "landing-why",
  "whats-on-quiz", "whats-on-sport", "whats-on-deal", "whats-on-music",
  // fixed actions, states, providers, and fallbacks
  "copy", "native", "whatsapp", "sms", "x", "instagram", "tiktok", "oauth", "manual",
  "draft", "ready", "active", "ending", "completed", "abandoned",
  "degraded", "skipped", "venue", "uk_place", "unknown",
  "arrived", "skipped", "swapped", "food_preview", "get_home_preview", "keep_going_preview",
  "food", "get_home", "keep_going", "hound", "raven", "fox",
  "create", "edit", "delete", "approve", "reject", "preference", "correction", "outcome",
  // reviewed domain enums
  "daytime", "after_work", "evening", "late_night", "morning", "afternoon", "night",
  "coffee", "af", "chill",
  "bender", "lit", "quiet", "cheeky", "match", "quiz", "date",
  "sport", "deal", "music", "gig",
  "photo", "pint_drop", "pint-drop", "event", "venue", "quote", "person", "side_quest",
  "photos", "camera", "document",
  "private", "unlisted", "public", "friends", "legacy", "anonymous",
  "direct", "site", "search",
  // A2HS platform values (#313): fixed enum, no UA strings
  "android", "ios-safari", "standalone", "unsupported",
  "CLS", "FCP", "INP", "LCP", "TTFB", "good", "needs-improvement", "poor",
  // Wave 0.5 fixed loop vocabulary.
  "auth", "inline_recap", "full_recap", "guest", "signed_in",
  "plan_accepted", "plan_saved", "plan_completed", "memory_reviewed", "story_published",
  // Wanted Wave A venue kinds (closed enum on wanted_created / wanted_fulfilled).
  "curated", "uk_base", "pending",
  // Share-link add funnel: the one surface, the two doors, the three outcomes.
  "add-link", "signin", "added", "failed", "unavailable",
  // Crowd occupancy: the three buttons, the four now-read states, the two
  // surfaces that may report. `degraded` and `pal` already sit above.
  "empty", "some-seats", "full", "fresh", "stale", "none", "venue-sheet",
  "place", "accept", "decline",
  // Out card sources. Closed set; never a free-text publisher or venue name.
  "ticketmaster", "common",
  // Late-food hours confidence (late_food_added). The bands "0" and "1-3" and
  // the recap visibilities "public"/"unlisted" already sit above.
  "high", "medium", "low",
  // Community-price funnel vocabulary: the drink taxonomy and the three
  // failure buckets.
  ...PRICE_SUBMIT_CATEGORIES,
  ...PRICE_ENTRY_STEPS,
  ...PRICE_SUBMIT_FAILURE_REASONS,
  ...MISSION_SURFACES,
  ...MISSION_REASONS,
  ...MISSION_OUTCOMES,
  ...CONTRIBUTION_GATE_STEPS,
  // Press-arrival vocabulary: Index surfaces and London borough codes.
  ...PINT_INDEX_SURFACES,
  ...PINT_INDEX_AREA_CODES,
  ...NIGHT_AREA_SLUGS,
  // Invite loop vocabulary: RSVP status and the closed reaction set.
  ...RSVP_STATUSES,
  ...REACTION_KEYS,
  // Journey events: the closed surfaces, reasons, channels and error kinds.
  ...STOP_ADDED_SURFACES,
  ...ROUTE_OPENED_SURFACES,
  ...PLAN_ONE_TAP_OUTCOMES,
  ...VOICE_END_REASONS,
  ...TABLE_REQUEST_SOURCES,
  ...TABLE_REQUEST_OUTCOMES,
  ...CONTENT_SHARE_CHANNELS,
  ...CONTENT_SHARE_SURFACES,
  ...ERROR_SHOWN_SURFACES,
  ...ERROR_SHOWN_KINDS,
]);

const TRUSTED_HANDOFF_REQUIRED_KEYS = {
  table_request_sent: ["source", "outcome"],
  offer_interaction: ["offerType", "offerAction"],
  pub_list_import_started: ["input_kind"],
  pub_list_import_matched: ["count_matched", "count_ambiguous", "count_unmatched"],
  pub_list_import_routed: ["stops"],
  near_answer_ready: ["source", "resultBand"],
  near_venue_opened: ["source", "positionBand"],
  near_mode_switched: ["mode"],
  desk_answer_served: ["outcome"],
  venue_accepted: ["source", "hasArea", "hasDate", "hasProvenance"],
  planning_handoff_opened: ["from", "to"],
  tonight_result_opened: ["kind", "localityBasis"],
  plan_draft_saved: ["stops", "grounded", "anchored", "routeReady", "source"],
  plan_accepted: ["stops", "grounded", "anchored", "routeReady", "source"],
  crew_committed: ["source", "participants", "routeReady"],
  crew_arrived: ["guestsArrived"],
  message_attach_selected: ["kind"],
  meaningful_core_action: ["action"],
  // Each price step needs a drink category and source, so pub contributions
  // cannot be mixed with food-place prices.
  price_submit_viewed: ["category", "source"],
  price_submit_opened: ["category", "source", "step"],
  price_submitted: ["category", "source"],
  price_submit_failed: ["category", "reason", "source"],
  price_submit_outcome: ["category", "outcome", "source"],
  contribution_gate: ["step"],
  mission_viewed: ["surface", "reason"],
  mission_opened: ["surface", "reason"],
  mission_dismissed: ["surface", "reason"],
  mission_submitted: ["surface", "reason", "outcome"],
  mission_newly_trusted: ["surface", "reason", "outcome"],
  mission_impact_opened: ["surface"],
  // An arrival with no surface, or a tap with no area, is an uncountable step
  // in a funnel whose whole value is the ratio between its steps.
  pint_index_viewed: ["surface"],
  pint_index_area_opened: ["surface", "area"],
  // Invite loop: a page view with no RSVP context, an RSVP with no status, or
  // a reaction toggle with no reaction/direction is an uncountable step in a
  // funnel whose whole value is the ratio between its steps - fail closed.
  invite_page_viewed: ["hasRsvps"],
  invite_rsvp_submitted: ["status", "isUpdate"],
  invite_reaction_toggled: ["reaction", "active"],
  landing_cta_clicked: ["target"],
  // A sheet open with no layer cannot be told apart from a sheet open on the
  // other layer.
  venue_sheet_opened: ["layer"],
  // The four loop moments. Each of these is one half of a ratio - a shortlist
  // shown against a shortlist taken, a brief seen against a brief opened - so a
  // step with no band, no confidence, no personalization answer or no
  // visibility is an uncountable event rather than a partial one, and fails
  // closed like the rest. `briefing_opened` and `voice_started` carry no props
  // at all and therefore require none.
  late_food_viewed: ["resultBand"],
  late_food_added: ["confidence"],
  briefing_viewed: ["personalized", "muted"],
  recap_viewed: ["visibility"],
  stop_added: ["surface"],
  crawl_locked: ["stops"],
  route_opened: ["surface"],
  pub_viewed: ["layer"],
  voice_ended: ["reason"],
  content_shared: ["channel", "surface"],
  error_shown: ["surface", "kind"],
  plan_one_tap: ["outcome"],
} as const satisfies Partial<Record<AnalyticsEventName, readonly string[]>>;

function includesValue(values: readonly string[], value: string | number | boolean): boolean {
  return typeof value === "string" && values.includes(value);
}

function isAllowedVerifiedOutcomeProp(
  name: "plan_draft_saved" | "plan_accepted" | "crew_committed",
  key: string,
  value: string | number | boolean,
): boolean {
  if (name === "plan_draft_saved") {
    if (key === "stops") return value === 1;
    if (key === "grounded" || key === "anchored") return value === true;
    if (key === "routeReady") return value === false;
    return key === "source" && includesValue(PLANNING_SOURCES, value);
  }
  if (name === "plan_accepted") {
    if (key === "stops") return value === 3;
    if (key === "grounded" || key === "routeReady") return value === true;
    if (key === "anchored") return typeof value === "boolean";
    return key === "source" && includesValue(PLANNING_SOURCES, value);
  }
  if (key === "source") return value === "shared-plan";
  if (key === "participants") {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 100;
  }
  return key === "routeReady" && typeof value === "boolean";
}

function isAllowedTableRequestProp(key: string, value: string | number | boolean): boolean {
  return key === "source"
    ? includesValue(TABLE_REQUEST_SOURCES, value)
    : key === "outcome" && includesValue(TABLE_REQUEST_OUTCOMES, value);
}

function isAllowedTrustedHandoffEventProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (name === "plan_draft_saved" || name === "plan_accepted" || name === "crew_committed") {
    return isAllowedVerifiedOutcomeProp(name, key, value);
  }
  switch (name) {
    case "table_request_sent":
      return isAllowedTableRequestProp(key, value);
    case "pub_list_import_started":
      return key === "input_kind" && value === "pasted_text";
    case "pub_list_import_matched":
      return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 40;
    case "pub_list_import_routed":
      return key === "stops" && typeof value === "number" && Number.isInteger(value) && value >= 3 && value <= 6;
    case "near_answer_ready":
      return key === "source"
        ? includesValue(NEAR_ANSWER_SOURCES, value)
        : key === "resultBand" && includesValue(["0", "1-3", "4+"], value);
    case "near_venue_opened":
      return key === "source"
        ? includesValue(NEAR_ANSWER_SOURCES, value)
        : key === "positionBand" && includesValue(["1", "2-3", "4+"], value);
    case "near_mode_switched":
      return key === "mode" && includesValue(["pint", "desk"], value);
    case "desk_answer_served":
      return key === "outcome" && includesValue(["answer", "thin"], value);
    case "venue_accepted":
      return key === "source"
        ? includesValue(ACCEPTANCE_SOURCES, value)
        : ["hasArea", "hasDate", "hasProvenance"].includes(key) && typeof value === "boolean";
    case "planning_handoff_opened":
      return key === "from"
        ? includesValue(HANDOFF_SOURCES, value)
        : key === "to" && includesValue(["map", "plan"], value);
    case "tonight_result_opened":
      return key === "kind"
        ? includesValue(["sport", "quiz", "deal", "music", "gig", "event", "other"], value)
        : key === "localityBasis" && includesValue(TONIGHT_LOCALITY_BASES, value);
    default:
      return true;
  }
}

function isAllowedLoopEventProp(name: AnalyticsEventName, key: string, value: string | number | boolean): boolean {
  if (["plan_generated", "plan_saved"].includes(name)) {
    if (key === "stops") return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 10;
    if (key === "grounded") return typeof value === "boolean";
  }
  if (key === "account" && (name === "plan_started" || name === "plan_generated"))
    return value === "guest" || value === "signed_in";
  if (name === "plan_saved" && key === "resumed") return typeof value === "boolean";
  if (name === "plan_completed") {
    if (key === "ending") {
      return typeof value === "string" && ["food", "get_home", "keep_going"].includes(value);
    }
    if (key === "crewNight") return typeof value === "boolean";
  }
  if (name === "memory_reviewed" && key === "source") {
    return typeof value === "string" && ["inline_recap", "full_recap"].includes(value);
  }
  if (name === "story_published") {
    if (key === "visibility") return typeof value === "string" && ["public", "unlisted"].includes(value);
    if (key === "contributors" || key === "moments") {
      return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;
    }
  }
  if (name === "meaningful_core_action" && key === "action") {
    return typeof value === "string" && (WEEKLY_MEANINGFUL_CORE_ACTIONS as readonly string[]).includes(value);
  }
  return true;
}

// UUID-shaped values (e.g. a plan invite's own row id) are the one exception
// to the fixed-enum string allowlist below: they are opaque, non-secret,
// server-generated identifiers — never free text, never the raw invite
// token/capability — so a format check is enough to keep them PII-free.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuidLike(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}


/** Per-prop-key validators that replace the generic enum check for that key. */
const CUSTOM_PROP_VALIDATORS: Partial<Record<string, (value: unknown) => value is string | number | boolean>> = {
  inviteId: isUuidLike,
  demandArea: (v): v is string => typeof v === "string" && PINT_INDEX_AREA_CODES.includes(v),
  pinBand: (v): v is string => typeof v === "string" && ["cheap", "average", "expensive", "unknown"].includes(v),
  dealLane: (v): v is true => v === true,
  offerType: (v): v is string => typeof v === "string" && includesValue(OFFER_TYPES, v),
  offerAction: (v): v is string => typeof v === "string" && includesValue(OFFER_ACTIONS, v),
};

/** poster_landing's props are checked against the medium list and the minted codes. */
function isAllowedPosterLandingProp(key: string, value: unknown): boolean {
  if (key === "medium") return isPosterMedium(value);
  if (key === "code") return typeof value === "string" && findPosterCode(value) !== null;
  return false;
}

function isAllowedLandingCtaProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (name !== "landing_cta_clicked" || key !== "target") return true;
  return includesValue(LANDING_CTA_TARGETS, value);
}

/**
 * Community-price funnel strictness. `category` used to share its key name
 * with `pub_pal_memory_changed`, whose vocabulary was a different closed set,
 * which is why the check is scoped to these three events rather than to the
 * key. That event is gone for want of an emitter and the scoping stays: a
 * check keyed on the KEY would quietly widen the next event to borrow the
 * name, which is the mistake this shape exists to prevent.
 */
function isAllowedSoftDrinksWaterProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (!name.startsWith("soft_drinks_water_")) return true;
  if (key !== "subtype") return true;
  return typeof value === "string" && /^soft-drink-[a-z0-9-]+$/.test(value);
}

function isAllowedPriceFunnelProp(name: AnalyticsEventName, key: string, value: string | number | boolean): boolean {
  if (!name.startsWith("price_submit")) return true;
  if (name === "price_submit_opened" && key === "step") return includesValue(PRICE_ENTRY_STEPS, value);
  if (name === "price_submit_opened" && key === "source") return value === "pub";
  if (key === "category") return includesValue(PRICE_SUBMIT_CATEGORIES, value);
  if (key === "reason") return includesValue(PRICE_SUBMIT_FAILURE_REASONS, value);
  if (key === "source") return includesValue(PRICE_SUBMIT_SOURCES, value);
  // The read-back verdict shares the mission vocabulary deliberately: one
  // definition of what a submission turned out to be worth, not two.
  if (key === "outcome") return includesValue(MISSION_OUTCOMES, value);
  return true;
}

/**
 * A Map venue sheet may name its pub LAYER and nothing else. The key is its
 * own, so the check is scoped to the event rather than shared with a `source`
 * or `venueKind` elsewhere in the registry.
 */
function isAllowedVenueSheetProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (name !== "venue_sheet_opened" || key !== "layer") return true;
  return includesValue(VENUE_SHEET_LAYERS, value);
}

function isAllowedMissionProp(name: AnalyticsEventName, key: string, value: string | number | boolean): boolean {
  if (!name.startsWith("mission_")) return true;
  if (key === "surface") return includesValue(MISSION_SURFACES, value);
  if (key === "reason") return includesValue(MISSION_REASONS, value);
  if (key === "category") return includesValue(PRICE_SUBMIT_CATEGORIES, value);
  if (key === "outcome") return includesValue(MISSION_OUTCOMES, value);
  return true;
}

function isAllowedContributionGateProp(name: AnalyticsEventName, key: string, value: string | number | boolean): boolean {
  if (name !== "contribution_gate" || key !== "step") return true;
  return includesValue(CONTRIBUTION_GATE_STEPS, value);
}

/**
 * Press-arrival strictness. `surface` and `area` each have their own
 * closed vocabulary, and `area` shares no key name with another event, so the
 * check is scoped to the three arrival events rather than to the keys.
 */
function isAllowedPintIndexArrivalProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (!name.startsWith("pint_index_")) return true;
  if (key === "surface") return includesValue(PINT_INDEX_SURFACES, value);
  if (key === "area") return includesValue(PINT_INDEX_AREA_CODES, value);
  return true;
}

/**
 * Invite loop strictness. `status` and `reaction` each have their own closed
 * vocabulary and share no key name with another event, so the check is
 * scoped to the two invite events rather than to the keys.
 */
function isAllowedInviteLoopProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (name === "invite_rsvp_submitted") {
    if (key === "status") return includesValue(RSVP_STATUSES, value);
    if (key === "isUpdate") return typeof value === "boolean";
  }
  if (name === "invite_reaction_toggled") {
    if (key === "reaction") return includesValue(REACTION_KEYS, value);
    if (key === "active") return typeof value === "boolean";
  }
  return true;
}

/** The night's arrival band: one of the three bands `lib/crew.ts` owns. */
function isAllowedCrewArrivedProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (name !== "crew_arrived") return true;
  return key === "guestsArrived" && includesValue(CREW_ARRIVED_BANDS, value);
}

function isAllowedMessageAttachProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (name !== "message_attach_selected" || key !== "kind") return true;
  return includesValue(["photos", "camera", "document"], value);
}

function isSignInProvider(value: unknown): boolean {
  return typeof value === "string"
    && (value === "google" || value === "apple" || value === "microsoft" || value === "email"
      || value === "email_resume" || value === "handle_password" || value === "phone");
}

function isAllowedJourneyProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (name === "stop_added" && key === "surface") {
    return includesValue(STOP_ADDED_SURFACES, value);
  }
  if (name === "crawl_locked" && key === "stops") {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 10;
  }
  if (name === "route_opened" && key === "surface") {
    return includesValue(ROUTE_OPENED_SURFACES, value);
  }
  if (name === "plan_one_tap" && key === "outcome") {
    return includesValue(PLAN_ONE_TAP_OUTCOMES, value);
  }
  if (name === "pub_viewed" && key === "layer") {
    return includesValue(VENUE_SHEET_LAYERS, value);
  }
  if (name === "voice_ended" && key === "reason") {
    return includesValue(VOICE_END_REASONS, value);
  }
  if (name === "content_shared") {
    if (key === "channel") {
      return includesValue(CONTENT_SHARE_CHANNELS, value);
    }
    if (key === "surface") return includesValue(CONTENT_SHARE_SURFACES, value);
  }
  if (name === "error_shown") {
    if (key === "surface") return includesValue(ERROR_SHOWN_SURFACES, value);
    if (key === "kind") return includesValue(ERROR_SHOWN_KINDS, value);
  }
  return true;
}

/**
 * The four loop moments' strictness (#252's named set, shipped 5 September
 * 2026). Each key belongs to exactly one of these events, so the checks are
 * scoped to the event names rather than to the keys: `confidence` and
 * `visibility` would both mean something else elsewhere in the registry.
 */
function isAllowedLoopMomentProp(
  name: AnalyticsEventName,
  key: string,
  value: string | number | boolean,
): boolean {
  if (name === "late_food_viewed" && key === "resultBand") {
    return includesValue(LATE_FOOD_RESULT_BANDS, value);
  }
  if (name === "late_food_added" && key === "confidence") {
    return includesValue(LATE_FOOD_CONFIDENCES, value);
  }
  if (name === "briefing_viewed") {
    return ["personalized", "muted"].includes(key) && typeof value === "boolean";
  }
  if (name === "recap_viewed" && key === "visibility") {
    return includesValue(RECAP_VISIBILITIES, value);
  }
  return true;
}

/** The `account` prop on plan_started and plan_generated. */
export function planAccountProp(signedIn: boolean): "guest" | "signed_in" {
  return signedIn ? "signed_in" : "guest";
}

export function isKnownEvent(name: string): name is AnalyticsEventName {
  return Object.prototype.hasOwnProperty.call(ANALYTICS_EVENTS, name);
}

/**
 * A prop value is safe only when it is a low-cardinality primitive: a short
 * string with no "@" (a cheap guard against emails / handles slipping in), a
 * finite number, or a boolean. Everything else is rejected.
 */
function isSafeValue(value: unknown): value is string | number | boolean {
  if (typeof value === "string") {
    return value.length > 0
      && value.length <= MAX_STRING_LEN
      && !value.includes("@")
      && SAFE_STRING_VALUES.has(value);
  }
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 && value <= 600_000;
  return typeof value === "boolean";
}

/**
 * Validate + narrow an event to exactly what the registry permits. Unknown
 * event names return null; unknown or unsafe prop keys/values are dropped
 * silently so a bad prop never blocks a legitimate event. The result is safe to
 * both send from the client and persist server-side.
 */
export function sanitizeEvent(
  name: string,
  props?: Record<string, unknown> | null,
): AnalyticsEvent | null {
  if (!isKnownEvent(name)) return null;
  const allowedKeys = ANALYTICS_EVENTS[name] as readonly string[];
  const out: AnalyticsProps = {};
  if (props && typeof props === "object") {
    for (const key of allowedKeys) {
      const value = (props as Record<string, unknown>)[key];
      if (value === undefined) continue;
      const customValidator = CUSTOM_PROP_VALIDATORS[key];
      // landing_cta_clicked's `target` is a closed enum whose strictness is
      // delegated to isAllowedLandingCtaProp below.
      const valid = (name === "sign_in_initiated" || name === "user_signed_up") && key === "provider"
        ? isSignInProvider(value)
        : key === "target" && name === "landing_cta_clicked"
          ? typeof value === "string"
            && isAllowedLandingCtaProp(name, key, value)
          : name === "poster_landing"
            ? isAllowedPosterLandingProp(key, value)
          : customValidator
            ? customValidator(value)
            : isSafeValue(value)
              && isAllowedLoopEventProp(name, key, value)
              && isAllowedTrustedHandoffEventProp(name, key, value)
              && isAllowedPriceFunnelProp(name, key, value)
              && isAllowedSoftDrinksWaterProp(name, key, value)
              && isAllowedMissionProp(name, key, value)
              && isAllowedContributionGateProp(name, key, value)
              && isAllowedPintIndexArrivalProp(name, key, value)
              && isAllowedInviteLoopProp(name, key, value)
              && isAllowedCrewArrivedProp(name, key, value)
              && isAllowedMessageAttachProp(name, key, value)
              && isAllowedLandingCtaProp(name, key, value)
              && isAllowedVenueSheetProp(name, key, value)
              && isAllowedLoopMomentProp(name, key, value)
              && isAllowedJourneyProp(name, key, value);
      if (valid) out[key] = value as string | number | boolean;
    }
  }
  // Fixed-schema outcomes and handoff discriminators fail closed. Unknown keys
  // are still dropped, but a missing or invalid required key rejects the whole
  // event rather than producing an ambiguous partial metric.
  const requiredKeys = TRUSTED_HANDOFF_REQUIRED_KEYS[name as keyof typeof TRUSTED_HANDOFF_REQUIRED_KEYS];
  if (requiredKeys?.some((key) => out[key] === undefined)) return null;
  return { name, props: out };
}
