# API Contracts — THE LOCAL

Source of truth: **issue #252** ("Spec: The Local — companion-led activation, night areas, late food, and retention OS") plus the 2026-07-16 Hardening Manifest. This document describes the integrated local implementation; it is not a branch-comparison ledger.

**Status legend used throughout:**

- **BASELINE** — present at the fixed `origin/main` baseline.
- **IMPLEMENTED LOCALLY** — present in the reviewed hardening worktree but not pushed.
- **DEFERRED** — explicitly outside this manifest or still awaiting an owner decision.

**The four Lane-2 endpoints** (`docs/plans/sol.md`) and their reconciled reality:

| `docs/plans/sol.md` name | Reality | Status |
| --- | --- | --- |
| `POST /api/plans/generate` | Editable route generation | IMPLEMENTED LOCALLY |
| `PATCH /api/plans/:id` | Status, context, and route replacement | IMPLEMENTED LOCALLY |
| `POST /api/plans/:id/actions` | Arrived / skipped / swapped | IMPLEMENTED LOCALLY |
| `GET /api/night-areas/:slug` | Detail plus `GET /api/night-areas?city=` catalogue | IMPLEMENTED LOCALLY |

Adjacent endpoints Codex also built and this contract now governs: `POST /api/plans/:id/complete`, `GET /api/late-food`.
The [night feature contracts](#55-night-feature-contracts) cover the additional Plan APIs.

---

## 0. Reconciliation summary — read this first

These are the places where Codex's implementation diverges from #252 or `docs/plans/sol.md`.

**Four of them were decided by the owner on 2026-07-16 and are RESOLVED. §12 is the record.** They are marked RESOLVED below and repeat the decision rather than the question, so a reader who stops here gets the same answer as a reader who reaches §12. Only two things are still open, and §12 lists those two and nothing else: the read and member-write rate-limit budgets (§0.3, §12.5) and the late-food evidence expansion (§12.6).

1. **Endpoint naming: `/api/plans/generate` vs #252's `/api/companion/recommend` - RESOLVED (§12.1).**
   #252's Implementation Decisions literally say `POST /api/companion/recommend`. Codex shipped `POST /api/plans/generate` instead, matching `docs/plans/sol.md`. **`docs/plans/sol.md` / Codex won.** `/api/plans/generate` is the endpoint; `/api/companion/recommend` is a superseded historical alias in #252. Do not build a parallel companion route. `app/api/companion/` does not exist and must not be created.

2. **Flat public errors are authoritative - RESOLVED (§12.2).** THE LOCAL clients consume `{ error: string, code: string, retryable: boolean, details? }`. `publicApiError()` emits that shape with `no-store`. The older nested `apiError()` is retained only for the shipped Heritage response and is not a THE LOCAL contract. See §7.

3. **Rate-limit scope - STILL OPEN (§12.5).** The [generation rate-limit contract](#rate-limit) owns Plan generation admission. Read/member-route budgets remain a separate owner decision; the matrix in §11 records current behavior without calling it implemented.

4. **`plan-generate` isolation is fixed.** See the [generation rate-limit contract](#rate-limit) for public and internal starter keys.

5. **Analytics vocabulary diverges from #252's registry - RESOLVED (§12.3).** #252 mandates a named set (`activation_started`, `area_selected`, `companion_selected`, `recommendation_returned`, `recommendation_accepted`, `plan_shared`, `plan_joined`, `late_food_viewed`, `late_food_added`, …). Codex instead added its own names (`night_description_submitted`, `planned_night_status_changed`, `planned_night_action`, `planned_night_completed`, `pub_pal_adopted`, `plan_invite_sent`, `plan_invite_opened`, `crew_committed`, `district_viewed`, …). **The shipped vocabulary won**, and #252's registry is amended to it: an event that already emits keeps its shipped name, and renaming one buys nothing. A #252 name for a moment that never emitted has no shipped name to keep, so it stands as written. That is where `late_food_viewed`, `late_food_added`, `briefing_viewed`, `briefing_opened`, `voice_started` and `recap_viewed` came from on 2026-09-05. §8 carries the correspondence table and what each moment may say.

6. **"Companion" is shipped as "Pub Pal" - RESOLVED (§12.4).** #252 says "companion" and `POST /api/companion/recommend`. Codex shipped the persona system as **Pub Pal** (`lib/pubPal.ts`, `app/api/pub-pal/*`). Same concept, different surface name. **"Pub Pal" is the product noun everywhere**: UI, code and analytics. "Companion" is #252's historical wording and is read as a synonym for it, never as a second thing to build.

7. **Late-food is evidence-gated.** All 20 Night Area slugs are represented. Only options with active official-operator evidence are returned; empty areas stay empty. ISO `at=` values affect weekly-hours ranking, and `fromLat`/`fromLng` compute an estimate from the actual final stop. Unknown opening/hygiene/walking-route evidence is labelled, never inferred.

8. **`GET/PUT /api/me/night-profile` is built.** It is owner-scoped by verified Supabase Auth id, backed by memory/Supabase stores, protected by optimistic concurrency and RLS, and mirrored by a validated versioned device adapter for anonymous use. Merge detection never chooses a winner; Account Hub requires explicit confirmation. See §9.

---

## 1. Shared conventions

### 1.1 Auth model — keyless-first + member-token

THE LOCAL follows the existing plans pattern: **value before sign-in.** There is no API key and no required account for the core loop.

- **Plan reads** (`GET /api/plans/:id` and Plan pages): a Plan id alone returns a redacted preview. Full state requires a valid host or guest capability. The projection owner is [`lib/planPrivacy.ts`](../lib/planPrivacy.ts), selected by [`resolvePlanProjection`](../lib/planPrivacyBoundary.server.ts). Night Area and late-food reads remain public.
- **Own saved Plans** (`GET /api/plans?offset=<n>`): a verified Supabase Auth bearer session lists the caller's non-terminal Plans that they host or have joined with a live seat, newest first, as `{ plans: [{ id, title, startTime }], total }`. Pages hold [`SAVED_PLAN_PAGE_SIZE`](../lib/authorCrawlList.ts) rows. A signed-out caller gets `401`, and responses are `private, no-store`. The profile shows that list under Crawls as My crawls.
- **Account crawl list** (`GET /api/plans`): requires a verified account bearer. It returns `{ crawls: [{ id, title, startTime }], next }` for Plans where the account holds an unrevoked crew seat, newest first, 20 per page. Social Crew Plans are excluded. Pass `next` back as `?before=` for the next page. A missing account is 401 `UNAUTHENTICATED`, a malformed cursor is 400 `INVALID_REQUEST`, and a failed read is a retryable 503 `PLAN_LIST_UNAVAILABLE`. The owner is [`lib/planAccountCrawls.server.ts`](../lib/planAccountCrawls.server.ts).
- **Create** (`POST /api/plans`, `POST /api/plans/generate`): keyless. Classic persistence mints an opaque **member token**, returned as `memberToken` and stored as a salted SHA‑256 hash. Generation returns a draft without a member credential. [Shortlist creation](#group-night-shortlists) returns organiser authority through an HttpOnly cookie instead of a body token.
- **Member-scoped writes** (`PATCH /api/plans/:id`, `POST /api/plans/:id/actions`, `POST /api/plans/:id/complete`, `POST /api/plans/:id/presence`): require the caller to present their member token, proving they belong to the crew.
  - Transport precedence follows the [shared capability reader](../lib/planMemberCapability.ts). Browser sessions use a path-scoped HttpOnly cookie. Clients can also supply an opaque Bearer token or a body field `memberToken`.
  - Presence refusals, including missing member authority, follow the [permission matrix](security/PERMISSION_MATRIX.md#findings-from-the-first-run).
- **Save a private recap** (`POST /api/plans/:id/recap`): the bearer authenticates the account. The request must also carry the Plan member token in its member cookie or body field `memberToken`. This route never uses the bearer as the Plan member token. The saved Memory belongs to the authenticated account. See [`planRecapPromote.server.ts`](../lib/planRecapPromote.server.ts) for completion matching and replay handling.

  Account Hub sends each confirmed recap to its Plan-specific endpoint, where the browser can attach that Plan's path-scoped HttpOnly cookie. The cookie stays inaccessible to scripts and keeps its existing scope. The legacy `POST /api/me/pending-plan-recaps` claim endpoint also separates account authentication from Plan authority. Browsers do not send the Plan cookie to that account-wide path, so legacy clients must supply each item's separate `memberToken`. Both endpoints prefer a supplied Plan cookie over the body token.

  Completion matching compares `completedAt` as an instant, so equivalent timestamp formats match. Each account saves at most one Memory per Plan completion.

- **Authenticated profile** (`/api/me/night-profile`): verified Supabase Auth bearer session; the caller id is server-derived and never accepted from body/query.

The member token is never logged or serialised back after the initial mint (`planMemberCapability` comment; `planStore` stores `token_hash` only).

### 1.2 Response caching

Most THE LOCAL routes are `Cache-Control: no-store` (`jsonNoStore` and flat `publicApiError` both enforce it). The two Night Area GETs are the static-data exception: `jsonCached` sets `public, max-age=0, s-maxage=3600, stale-while-revalidate=86400` because their bodies are deployment facts plus review timestamps.

### 1.3 City scoping

`cityId` is validated by `parseCityId` (`lib/cities.ts`); `DEFAULT_CITY_ID = "london"`. A Night Area belongs to exactly one city; generate returns `422` if the selected area's `cityId` ≠ the request `cityId`. IMPLEMENTED LOCALLY.

### 1.4 Public venue eligibility

[`isNonPublicVenueName`](../lib/venueKindFilters.ts) detects names that indicate access for members, students or staff.
This name check does not confirm current admission rules.

The affected paths apply these checks.

- Plan generation excludes matching venues from its candidates, including swap alternatives and ending extensions.
- Pub Pal's `propose_plan` excludes matching venues before ranking its draft stops.
- The Plan pub picker uses `isPublicRankablePub`, which also checks [venue kind](rules/lib-venues-areas-listings-and-nights.md#a-venue-kind-is-a-closed-list-with-one-owner-and-a-non-pub-kind-is-present-but-n).
- **Host this on a date** first omits story stops whose supplied names match, through `planStopsFromStory`.
- Plan creation and route replacement resolve each venue ID through [`planStopResolver`](../lib/planRoute.ts) before checking its canonical name.
  Listed venue aliases use the current venue for lookups but retain the submitted stop ID.
  This preserves historical actions and signed anchor bindings.
  A public-looking caller label cannot bypass this check.
  Creation returns `400 PLAN_VENUES_INVALID` with "Choose listed venues." for a refused stop.
  Route replacement returns `400 PLAN_ROUTE_INVALID` for a refused stop.
  Both reject the request rather than save a shortened route.
  Listed `place:<poi id>` meeting points retain their separate resolver path.

Regression coverage: `__tests__/planNonPublicVenueFence.test.ts`, `__tests__/palProposePlanNonPublicVenue.test.ts`, `__tests__/planVenueOptions.test.ts`, and `__tests__/planStopPublicEligibility.test.ts`.

---

## 2. Core lifecycle types (per #252 TL-1)

Defined in `lib/nightPlanning.ts` and `lib/plan.ts`. **Status: IMPLEMENTED LOCALLY** unless noted.

### 2.1 NightContext + Daypart

```ts
// lib/nightPlanning.ts
export const DAYPARTS = ["daytime", "after_work", "evening", "late_night", "get_home"] as const;
export type Daypart = (typeof DAYPARTS)[number];

export const PARTY_TYPES = ["solo", "friends", "work"] as const;
export type PartyType = (typeof PARTY_TYPES)[number];

export const BUDGETS = ["value", "standard", "treat"] as const;
export type Budget = (typeof BUDGETS)[number];

export type NightAreaSlug =
  | "clapham" | "victoria" | "piccadilly-soho" | "canary-wharf" | "barnes" | "chiswick"
  | "shoreditch" | "camden" | "brixton" | "bermondsey-london-bridge" | "kings-cross" | "islington"
  | "dalston" | "peckham" | "greenwich" | "hammersmith" | "balham" | "marylebone" | "richmond" | "putney";

import type { NightContext } from "../lib/nightPlanning";

// Attribution of *why* the inferred context looks the way it does:
export type ContextReason = { field: keyof NightContext; evidence: string; explanation: string };
export type InferredNightContext = { context: NightContext; confidence: number; reasons: ContextReason[] };
```

[`NightContext` and its cleaners](../lib/nightPlanning.ts) own the complete context shape, including drink category, zero-proof intent, stop count, and budget limit. [`parsePlanGenerationRequest`](../lib/planGenerationRequest.ts) owns generation request validation. Reuse these definitions rather than maintaining a second schema here.

### 2.2 PlannedNight lifecycle

```ts
// lib/plan.ts
export const PLANNED_NIGHT_STATUSES = ["draft", "ready", "active", "ending", "completed", "abandoned"] as const;
export type PlannedNightStatus = (typeof PLANNED_NIGHT_STATUSES)[number];

// Legal transitions (canTransitionPlannedNight): identity always allowed, plus:
//   draft   → ready | abandoned
//   ready   → draft | active | abandoned
//   active  → ending | completed | abandoned
//   ending  → active | completed | abandoned
//   completed → (terminal)
//   abandoned → (terminal)

export type CrawlEnding = "food" | "get_home" | "keep_going";

export type PlanActionDTO = {
  id: string;
  type: "arrived" | "skipped" | "swapped" | "ending";
  stopPosition: number | null;
  ending: CrawlEnding | null;
  createdAt: string;
};
```

### 2.3 Plan DTOs

```ts
// lib/plan.ts
export type PlanDTO = {
  id: string;
  title: string;
  startTime: string;      // ISO
  createdAt: string;      // ISO
  routeRevision?: number | string; // incremented ONLY when the ordered route is replaced; legacy = 1
  status?: PlannedNightStatus;     // legacy records default to "draft"
};

import type { PlanStopDTO } from "../lib/plan";

export type PlanState = {
  plan: PlanDTO;
  stops: PlanStopDTO[];
  crew: CrewMemberDTO[];        // { id, name, status, joinedAt, updatedAt } — see lib/crew
  context?: NightContext | null;
  actions?: PlanActionDTO[];
  ending?: CrawlEnding | null;
};

export type PlanCompletionDTO = {
  id: string;
  planId: string;
  ending: CrawlEnding;
  terminalVenueId: string | null;
  finalPintDropId: string | null;   // always null for now — attaching one is refused (see §5.4)
  routeRevision: number;
  routeSnapshot: PlanStopDTO[];
  completedAt: string;
};
```

`PlanDTO`, `PlanStopDTO`, `PlanState.{plan,stops,crew}` and `isPlanId` are BASELINE. Route revision, lifecycle, ending, action, completion, context and selected-ending fields are IMPLEMENTED LOCALLY.

### Selected-drink price evidence

[`PlanStopDTO`](../lib/plan.ts) can carry optional `selectedDrinkPriceEvidence`. Its type, accepted values, and display description are owned by [`lib/planSelectedDrinkPriceEvidence.ts`](../lib/planSelectedDrinkPriceEvidence.ts). This is a dated community report with no recorded serving size, not a current glass price or a comparable route budget. Contributor identity and private report metadata are not part of the saved value. The Plan read boundary in §1.1 also governs this evidence.

Create, route replacement, and proposal creation treat submitted evidence as a hint. [`resolvePlanSelectedDrinkPriceEvidence`](../lib/planSelectedDrinkPriceEvidence.server.ts) checks the canonical venue, context category, pence, and report timestamp against current trusted server prices. Missing, mismatched, stale, degraded, or truncated evidence is omitted without rejecting an otherwise valid route. Trust eligibility remains governed by [ADR 0010](adr/0010-community-price-trust.md).

Creation hashes canonical submitted intent, including the cleaned hint, independently of the mutable server price lookup. A replay of the same create request returns the saved Plan with evidence revalidated against current public prices. A changed submitted hint conflicts. Route replacement revalidates hints; context edits clear live stop evidence that no longer matches. Replacement also checks the effective context while holding the Plan row lock.

Accepted proposals copy their proposal-time evidence only when it matches the current drink category and the context is not zero-proof. Durable acceptance checks that context while holding the Plan row lock.

Completion records preserve their stored route snapshot when the live route changes. Responses revalidate evidence on Plan stops, proposals and completions, including replays. Hidden, removed, stale or unsupported evidence is omitted. Failed price reads also omit evidence. Revalidation never replaces the saved amount or report date. Anchor-only generation can return selected-drink evidence; the map-to-Plan transfer still omits it.

The SQL in [`supabase/migrations/`](../supabase/migrations/) and its matching [rollbacks](../supabase/migrations/rollback/) owns durable storage, lifecycle writes, and database value constraints. `plans.night_context` holds planning intent, not per-stop price evidence; proposal and completion snapshots have their own lifecycles. A missing-column read can fall back to the legacy route without evidence; an older write RPC can return a route without saving evidence. Inspect the returned state before claiming a report was saved. Applying migrations to shared infrastructure remains an operator decision. The [local proof record](https://github.com/Singularityszn/pubmax/blob/9ca837207f9bca5e8bba45dc967656d9d1bc7384/docs/proof/wine-intent/saved-plan-price-persistence-blocker.md) records checks, not deployment state.

### 2.4 NightArea catalogue

```ts
// lib/nightAreas.ts
export type CoverageStatus = "discovered" | "captured" | "reviewed" | "route_ready" | "paused";

export type RouteReadyGateCode =
  | "venue_density" | "identity_conflict" | "price_coverage" | "amenity_coverage" | "opening_hours"
  | "transport_anchor" | "route_feasibility" | "terminal_get_home" | "terminal_food"
  | "stale_review" | "unreviewed_source";

export type RecentSignal = {
  id: string; sourceUrl: string; publisher: string; publishedAt: string; claim: string;
  confidence: number; reviewStatus: "reviewed"; expiresAt: string;
};

export type GateCheck = {
  code: RouteReadyGateCode; required: boolean; passed: boolean;
  observed: number | string | null; threshold?: number | string; evidenceRefs: string[];
};
export type NightAreaGate = { version: 1; passed: boolean; checks: GateCheck[] };

export type NightArea = {
  slug: NightAreaSlug;
  cityId: CityId;
  name: string;
  aliases: string[];
  centre: { lat: number; lng: number };
  radiusKm: number;
  transportAnchors: string[];
  demandWave: 0 | 1 | 2 | 3;
  description: string;
  daypartGuidance: Record<Daypart, string>;
  recentSignals: RecentSignal[];            // currently seeded empty
  coverageStatus: CoverageStatus;
  coverageScore: number;
  routeReadyReasons: RouteReadyGateCode[];
  missingEvidence: RouteReadyGateCode[];
  gate: NightAreaGate;
  lastReviewedAt: string | null;
  reviewExpiresAt: string | null;
};
```

The catalogue supplies public area geography. It has no review evidence source. Every area remains unreviewed, with a zero coverage score, no review dates, and no passed required checks. Each check has an unknown observation and no evidence references. `nightAreaHasRouteReadyProof` and `isNightAreaRouteReady` return false, including for fixtures, arbitrary URLs, or renamed references. `validateNightAreaCatalogue` checks unique slugs and aliases, coordinates, and anchor shape. An anchor list may be empty. Named stations remain geographic candidates, without checked live journeys or last-service times.

Area readiness describes confidence and does not gate Plan generation. A draft can still use canonical pub and price data under the [generation constraints](#3-post-apiplansgenerate--grounded-plan-generation). The [priced-landing contract](specs/governed-priced-landings/PRODUCT.md#which-pages-exist) owns publication rules.

---

## 3. `POST /api/plans/generate` — grounded Plan generation

**Status: IMPLEMENTED LOCALLY.** (This is `docs/plans/sol.md`'s `/api/plans/generate`; supersedes #252's `/api/companion/recommend`.)

The endpoint supports keyless generation. It produces a grounded draft route from a Night Area and NightContext, with per-stop reasons and explicit context attribution. The [stop-count policy](rules/lib-venues-areas-listings-and-nights.md#a-plan-may-be-one-pub-and-lib-planstopcount-ts-is-the-whole-vocabulary) owns the supported counts and default. This endpoint does not persist a Plan. The client can save the returned draft through `POST /api/plans`.

### Request

```ts
type GeneratePlanRequest = {
  cityId?: string;              // default "london"; validated by parseCityId
  query?: string;              // free-text night description; parsed by inferNightContext
  context?: Partial<NightContext> | NightContext; // see reconciliation below; MUST resolve a nightArea
  planStartIso?: string;
  anchor?: {                    // the accepted pub, when the person kept one first
    venueId: string;
    source: PlanningIntentSource;   // "near" | "map-search" | "tonight" | "pal"
    acceptedArea: PlanningIntentArea;
    startsAt: string | null;
  };
};
// At least one of `query` or `context` is required.
```

### Accepted-pub anchor

An `anchor` is always authoritative; a request without one keeps the generic,
unanchored selection path. The anchored lane answers `200` with an `outcome`:

| `outcome` | Meaning | Body shape |
| --- | --- | --- |
| `route` | The anchor is Stop 1 of a full grounded route | ordinary `stops` plus `anchored`, `anchorVenueId`, `anchorSource`, `groundingProof` |
| `anchor-only` | The anchor stands, but too few companions ground a route | one Stop, `routeReady: false`, `reason: "ANCHOR_COMPANIONS_INSUFFICIENT"` |
| `anchor-conflict` | The anchor itself cannot carry a route now | `stops: []`, `grounded: false`, plus `reason` and a reader-visible `message` |

Successful outcomes bind Stop 1 and the signed proof to the submitted `anchor.venueId`, including a listed historical alias.

`anchor-conflict` is a `200` with no Stops, so a caller must branch on
`outcome` before it treats an empty `stops` array as no match.

[`reconcilePlanContext`](../lib/planGenerationContext.ts) applies query inference, explicit context corrections, then completed intake fields in that order. Area focus follows the [specific precedence below](#area-focus). Recognised price limits can tighten the resulting budget as described below. `context.nightArea` must resolve. A `null` area returns `422`.

The optional `planStartIso` request field carries the displayed **First pint** time as a canonical UTC ISO timestamp.
If present, an invalid value, including `null`, returns `400 MALFORMED_REQUEST` with "Plan start time is invalid."
When no query, context correction, or completed intake supplies a daypart, generation derives the default daypart from this timestamp.
This fallback remains attributed to `default`. It creates no explicit time choice or query evidence.
Without this field, generation retains the request-clock fallback.
Coverage: `__tests__/planAutomaticStart.test.ts` and `__tests__/planGenerationRequest.test.ts`.

The composer always includes `context` through [`buildPlanGenerationIntakeBody`](../lib/planIntake.ts). It derives transport requirements from the current description, including empty or whitespace-only text. Removing transport wording removes the previous inferred requirement. An `explicitContext.transportConstraints` override still takes precedence. Recovered drink, food, and atmosphere choices remain intact.

The composer sends requested stop intent through the [stop-count and draft recovery contract](rules/lib-venues-areas-listings-and-nights.md#a-plan-may-be-one-pub-and-lib-planstopcount-ts-is-the-whole-vocabulary). Request and component coverage live in `__tests__/planIntake.test.ts` and `__tests__/planComposerDescribeLink.test.ts`.

### Area focus

`piccadilly-soho` remains one Night Area. Its optional `context.areaFocus` distinguishes its sub-areas without changing the area slug.
[`nightAreaFocus.ts`](../lib/nightAreaFocus.ts) owns the accepted values, geographic boundaries and focus labels.

Focus precedence is:

1. Query words naming Soho or Piccadilly decide the focus. Naming both selects the whole area.
2. Otherwise, explicit `context.areaFocus` decides. A `null` value selects the whole area.
3. Without either input, generation uses the whole area. The intake patch alone never establishes focus.

Reconciliation removes a focus that does not belong to the resolved Night Area.
The composer sends focus explicitly on every generation request, using description words, wizard or Tune choices, or recovered context.
A whole-area Tune choice sends `null`. A later wizard choice replaces that choice.
The composer persists its explicit choice with the draft and accepts the server-reconciled focus for the generated route.
An area choice made during generation keeps priority over the response and marks that result stale.

[`preparePlanGeneration`](../lib/planGeneration.server.ts) filters the shared candidate pool by focus and measures distance from its centre.
The [Crawl planner guide](../README.md#features) owns the user-visible scope, shortfall and regeneration behaviour.
Coverage: `__tests__/planGenerateRoute.test.ts`, `__tests__/planComposerChipIntent.test.ts` and `__tests__/planComposerAccountBoundary.test.tsx`.

### Response `200`

```ts
type GeneratePlanResponse = {
  inferredContext: NightContext;        // the merged context actually used
  confidence: number;                   // 0.62 (no area match) .. 0.86 (area matched in text)
  explanations: ContextReason[];        // { field, evidence, explanation }[] — WHY the context was inferred
  stops: Array<{
    venueId: string;
    venueName: string;
    position: number;                   // zero-based stop order
    reason: string;                     // per-stop grounded reason (distance + up to 2 context reasons)
    alternatives: Array<{ venueId: string; venueName: string }>; // next-best swaps
  }>;
  contextEffects: string[];             // ranking inputs named by the generation route
  missingContextEvidence: string[];     // data we could not honour: e.g.
                                        //   "venue_accessibility","per_venue_transport","food_terminal_specificity"
  relevantSignals: RecentSignal[];      // area.recentSignals (reviewed only)
};
```

[The generation route](../app/api/plans/generate/route.ts) owns which inputs appear in `contextEffects` and under which conditions.

Generation reports ranking inputs in `contextEffects`, per-stop grounding in `reason`, and inferred context in `explanations`. `missingContextEvidence` names constraints the engine could not ground.

`planningConfidence.missingEvidence` also names area and operational gaps. Planning confidence, generated stops, anchor-only stops, and get-home options carry no `night_area_review` provenance without supported review evidence. Venue and signal provenance retain their own sources. An anchored result's top-level `routeReady` records its grounded-route lifecycle, separately from area confidence. It does not certify an area review.

The [Plan result contract](rules/components-venue-plan-and-message-surfaces.md#the-plan-result-is-a-route-and-the-settings-sit-behind-it) owns the visible opening and travel notice and draft recovery behaviour.

The response excerpt above omits price fields. [`buildPlanGenerationStops`](../lib/planGenerationDto.ts) owns their projection on ordinary stops and alternatives. [`planScoringDrinkCategory`](../lib/planGenerationRanking.ts) decides which selected category [`scoreVenueForPlan`](../lib/planGenerationRanking.ts) may rank on: any non-beer category without zero-proof, and only `soft-drink` with zero-proof. A non-beer value request uses corroborated community prices for that category. Its price reason names the category and amount. An explicit Soft drinks zero-proof request ranks only matching corroborated Soft drinks reports under every budget, with one price reason per stop. Other zero-proof requests keep the generic alcohol-free report and Venue Dataset amenity signals, and an alcoholic category gains no category ranking. `contextEffects` names `drinkCategory` when either category path applies. Ranking on a category price does not create selected-drink evidence or a budget total. Non-beer responses contain no pint estimate or pint evidence. Zero-proof requests also suppress pint output. Partial or degraded selected-category reads add a coverage warning.

[`planBudgetSummary`](../lib/planGenerationDto.ts) returns unknown per-person and crew totals and `withinLimit: null` for non-beer and zero-proof contexts, with basis `selected-drink-price-unavailable`. Individual community reports do not establish comparable servings for a budget total. No selected category, or explicit beer without zero-proof, retains the pint path. Keep-going extensions likewise omit pint figures for other drinks. Persistence follows the [selected-drink evidence contract](#selected-drink-price-evidence).

Unanchored generation with a per-person ceiling requires usable budget evidence. Non-beer and zero-proof contexts cannot satisfy it with pint prices, so they return `422 GROUNDED_CONSTRAINTS_UNSATISFIED` with `details.rejected.budgetEvidence` rather than an estimated route within the ceiling. [`selectPlanGenerationCandidates`](../lib/planGenerationSelection.server.ts) owns the selection boundary.

An ask that names a dry round ([`lib/dryRound.ts`](../lib/dryRound.ts), the planner's "Dry round" option adds "an alcohol-free dry round") is a zero-proof night whatever the context says, and [`preparePlanGeneration`](../lib/planGeneration.server.ts) keeps only candidates with a listed alcohol-free price from the /near alcohol-free lane. Fewer such pubs in the area than stops returns `422 DRY_ROUND_TOO_FEW`, naming them, with `details.listedVenueCount` and `details.requestedStopCount`; nothing is padded. A lane that could not be read returns a retryable `503 DRY_ROUND_PRICES_UNAVAILABLE`. A kept pub with no listed price is an `anchor-conflict` with reason `DRY_ROUND_ANCHOR_UNLISTED`. A dry round response adds `dryRound.venues[]` for every stop and alternative: `{ venueId, alcoholFree: { priceGbp, drinkLabel, measure, publisher, observedOn }, pint: { pence, publisher, observedAt } | null }`, the pint only where its canonical evidence names a publisher and a day, and `contextEffects` names `dryRound`. Stops keep the zero-proof price rules above.

The route planner has no menu-item or nutrition evidence. [`preparePlanGeneration`](../lib/planGeneration.server.ts) checks the query and reconciled `foodNeeds` before route selection. Detected meal-price, dietary, or calorie constraints return `422 MEAL_CONSTRAINTS_UNSUPPORTED` with an explicit limitation. A food-serving venue preference alone remains supported.

Drink-owned prices in the query and each `foodNeeds` field share one recognition boundary in [`planPriceAmounts`](../lib/planPriceLimits.ts). Pint, beer, and unspecified drink limits constrain recorded beer pint prices. Both price directions retain the strictest pint ceiling separately from route totals. The strictest recognised route budget also tightens any reconciled context ceiling. Candidates and alternatives require attributable, non-stale canonical evidence at or below the pint ceiling. When a pint ceiling applies, each returned stop and alternative retains that canonical `priceEvidence`, including its amount, source, and observation date. The response also identifies `priceCategory: "beer"` and `priceServing: "pint"`, even without a route-total budget. Explicit other servings, quantities, non-beer selections, and zero-proof selections return `422 DRINK_PRICE_CONSTRAINTS_UNSUPPORTED` when they request these drink limits. The planner does not convert bottle, cocktail, or half-pint prices into pints.

### Budget route search

[`planRouteOptimizer`](../lib/planRouteOptimizer.ts) first searches a bounded candidate slice selected by score. It keeps any feasible result from that search. If a total-price ceiling applies and that search fails, it tries one slice selected by price when that slice differs. Both slices use the same candidate and per-operator limits defined in the optimiser. Both searches evaluate candidates in score order.

The beam search checks the cheapest unused candidates needed to complete each partial route. It discards that partial route if the minimum total exceeds the ceiling or too few candidates remain. This lower bound does not establish feasibility under the other hard constraints.

This policy applies to ordinary routes and anchored companions. The affordable search preserves all hard constraints. The operator-diversity fallback runs only when the score search and any affordable search fail under that preference. These searches remain bounded heuristics and can miss a feasible route outside their search limits.

### Errors

| Status | Condition | Current body |
| --- | --- | --- |
| `400` | malformed JSON | `MALFORMED_REQUEST` |
| `400` | neither `query` nor `context` | `NIGHT_CONTEXT_REQUIRED` |
| `400` | invalid `cityId` | `CITY_INVALID` |
| `422` | detected meal-price, dietary, or calorie constraint | `MEAL_CONSTRAINTS_UNSUPPORTED` |
| `422` | drink price limit requires an unsupported drink or serving | `DRINK_PRICE_CONSTRAINTS_UNSUPPORTED` |
| `422` | no `nightArea` resolved | `NIGHT_AREA_REQUIRED` |
| `422` | area not in requested city | `NIGHT_AREA_CITY_MISMATCH` |
| `422` | fewer grounded venues than the requested stop count | `GROUNDED_VENUES_INSUFFICIENT` |
| `422` | bounded searches find no unanchored route satisfying every hard constraint | `GROUNDED_CONSTRAINTS_UNSATISFIED` |
| `422` | a dry round with fewer listed alcohol-free pubs than stops | `DRY_ROUND_TOO_FEW` |
| `429` | rate limited | `RATE_LIMITED` (`retryable: true`) |
| `503` | the listed alcohol-free prices a dry round needs could not be read | `DRY_ROUND_PRICES_UNAVAILABLE` (`retryable: true`) |

Every row uses the flat body described in §7. Coverage/confidence warnings are returned with successful editable routes; coverage readiness does not block generation.

### Rate limit

The default budget is **8 requests / 60s**. Public requests use
`plan-generate:${hashIp(clientIp(request))}` in both memory and durable limiters.
Raw IP addresses never enter the limiter key. The server-created prerendered
starter uses `plan-generate:starter` with the same budget. Only the exact
`Request` object admitted by `lib/planStarterAdmission.server.ts` receives that
key, once. A URL, header or body cannot select it. Warmup `GET` is not limited.

### Idempotency

Non-idempotent but side-effect-free: it persists nothing, so retries are safe.

### Keyless-mode behaviour

Local demos need no external provider keys. Generation mints a grounding proof, not a member credential; persistence happens later on `POST /api/plans`. Signing follows the [keyless signing boundary](DEPLOYMENT.md#keyless-signing-boundary).

### Analytics

Emit `night_description_submitted { area, daypart }` on submit; the owner-resolved event mapping remains documented in §8.

---

## 4. `PATCH /api/plans/:id` — revise a Planned Night

**Status: IMPLEMENTED LOCALLY.** Member-scoped. One of three mutations (never combined in a way that conflicts):

### Request

```ts
type PatchPlanRequest = {
  memberToken?: string;              // Optional body fallback. See §1.1 for transport.
  status?: PlannedNightStatus;       // must be a legal transition from current status
  context?: NightContext;            // full context (strict cleanNightContext)
  stops?: Array<Pick<PlanStopDTO, "venueId" | "selectedDrinkPriceEvidence">>; // canonical route replacement
  expectedRouteRevision?: number;    // REQUIRED with `stops` — optimistic concurrency
  groundingProof?: string;           // with `operationKey`: claims this replacement is the grounded upgrade
  operationKey?: string;             // the generation operation the proof was minted for
};
```

Rules:
- `stops` replacement requires `expectedRouteRevision` and must NOT be combined with `status`.
  `canonicalPlanRoute` requires distinct canonical venue identities and a supported count under the [stop-count policy](rules/lib-venues-areas-listings-and-nights.md#a-plan-may-be-one-pub-and-lib-planstopcount-ts-is-the-whole-vocabulary).
  A route cannot contain both an alias and its current venue ID.
  Each ID must resolve under the [public venue eligibility rules](#14-public-venue-eligibility), which return canonical names.
  Replacing the route increments `routeRevision`.
- Route replacement uses the first-pub and completed-prefix checks described in [§5.5](#55-night-feature-contracts).
- The grounded upgrade is permanent and unflagged: a `stops` replacement carrying a `groundingProof` plus an `operationKey` is verified against the exact new order, and only that path raises a one-Stop anchor draft to a grounded route and emits `plan_accepted` once. A legacy V1 creation proof is not an upgrade claim and takes the ordinary update path. Every V2 proof failure is a `422`.
- `context` must pass strict `cleanNightContext` or `400`.
- At least one of `status` / `context` / `stops` must be present.
- `status` change is rejected if `canTransitionPlannedNight(current, next)` is false (`403`/`400` via store).

### Response `200`

Full `PlanState` (updated).

### Errors (current)

| Status | Condition |
| --- | --- |
| `404` | bad/unknown plan id |
| `400` | malformed body / invalid context / bad stop set / missing revision / nothing to update |
| `403` | member token cannot edit this Plan |
| `409` | `expectedRouteRevision` stale — `"That Crawl Route has changed. Refresh and try again."` |
| `422` | grounded upgrade refused - `PLAN_ANCHOR_PROOF_*` (expired, route mismatch, operation mismatch, invalid) or `PLAN_ANCHOR_OUTCOME_MISMATCH` |

### Idempotency

Route replacement is **optimistically concurrent** via `expectedRouteRevision` → `409` on mismatch (this is the idempotency/lost-update guard). Status transitions are idempotent (identity transition allowed).

### Rate limit

**DEFERRED.** No limiter currently on PATCH; the owner must set the member-write budget.

### Analytics

`planned_night_status_changed { status }` (Codex). #252 equivalent: `recommendation_accepted` on first accept.

---

## 5. `POST /api/plans/:id/actions` — record a stop action

**Status: IMPLEMENTED LOCALLY.** Member-scoped stop actions. These record explicit actions, not live location.

### Request

```ts
type PlanActionRequest = {
  memberToken?: string;         // Optional body fallback. See §1.1 for transport.
  type: "arrived" | "skipped" | "swapped";  // "ending" is REJECTED here (goes via /complete)
  stopPosition: number;         // integer 0..7; bound requests must match a current stop
  expectedRouteRevision?: number; // positive integer, required together with venueId
  venueId?: string;             // stored stop ID at stopPosition in that revision
  idempotencyKey?: string;      // fallback if no Idempotency-Key header
};
```

New Night mode requests include both binding fields, including requests queued offline.
The stores check the route revision and venue before inserting a bound action.
Use the stop's stored `venueId`, including a historical alias, for this binding.
For a Plan that accepts new actions, an authorised stale binding returns a conflict even if the host removed the tapped stop.
An identical accepted retry returns its original action even after a safe route revision.
Legacy requests may omit both fields. They remain unstamped and establish neither a table location nor a completed-stop mystery reveal.
Only bound arrivals can fulfil a signed-in owner's Wanted entry.

### Response `201`

Full `PlanState` (with the new action in `actions[]`). Side effect: recording any action moves a `draft`/`ready` plan to `active`.

### Errors (current)

| Status | Condition |
| --- | --- |
| `404` | bad/unknown plan id |
| `400` | malformed body, invalid action or binding, or missing/invalid idempotency key |
| `403` | member token cannot update this Plan |
| `409` | `PLAN_CLOSED` for a new action on a completed or abandoned Plan, with `retryable: false` |
| `409` | `PLAN_ROUTE_CHANGED` when the route revision or the venue in that slot changed since the tap; `PLAN_IDEMPOTENCY_CONFLICT` when the same key is reused for another payload |
| `429` | action request limit reached |
| `503` | Plan storage unavailable |

After a bound action conflicts, the handler reads the current Plan to classify the conflict.
If that read cannot confirm a route change, the response keeps `PLAN_IDEMPOTENCY_CONFLICT`.
`PLAN_ROUTE_CHANGED` has `retryable: false` and the message "The route changed. Review the stops and try again."
Night mode displays this message when it handles the refused tap or its queued replay while mounted.

The client outbox keeps network failures, HTTP 5xx responses and HTTP 408, 425 and 429 responses pending with the original idempotency key.
A future `Retry-After` value defers replay until that deadline.
Without a valid future deadline, HTTP 408, 425 and 429 responses schedule a retry after ten seconds.
An active outbox subscriber schedules the retry. Network failures and headerless HTTP 5xx responses wait for another flush trigger.

### Idempotency

Each request requires an `Idempotency-Key` header or a body `idempotencyKey`.
The [mutation key helper](../lib/planMutationHttp.ts) defines precedence and validation.
Identical retries return the saved action without another insertion, including after the Plan completes or is abandoned.
A different payload with the same key returns `409`.

### Rate limit

The handler limits requests to 30 per hashed client per minute.

### 5.4 Adjacent: `POST /api/plans/:id/complete` (+ `GET`)

**Status: IMPLEMENTED LOCALLY.** Terminal transition to a completed Planned Night.

```ts
// POST body
type CompletePlanRequest = {
  memberToken?: string;            // Optional body fallback. See §1.1 for transport.
  ending: "food" | "get_home" | "keep_going";
  expectedRouteRevision: number;   // required, > 0 — optimistic concurrency
  terminalVenueId?: string;        // required when ending === "food"
  endingSelection: EndingSelection; // required; canonicalized against server-owned evidence
  finalPintDropId?: unknown;       // MUST be absent — presence returns 400 (ownership not yet verifiable)
};
```

- `POST` → `{ plan, completion }`. HTTP `201` when newly created, `200` when already completed (**idempotent** via `complete_plan_atomic` returning `already_completed`).
- `GET /api/plans/:id/complete` → `{ completion: PlanCompletionDTO | null }` (public read).
- Errors include `404` for an unknown Plan, `400` for invalid input, `403` for a member who cannot complete, and `503` for unavailable storage.
- Invalid input includes malformed requests, missing food terminals, a supplied `finalPintDropId`, or no qualifying arrival (`PLAN_ARRIVAL_REQUIRED`).
- After rate limiting and Plan ID validation, the route requires a JSON object.
  Malformed JSON, `null`, arrays, and scalars return `400 MALFORMED_REQUEST`.
- A changed route revision returns `409 PLAN_ROUTE_CONFLICT`.
- An abandoned Plan refuses a new completion with `409 PLAN_CLOSED` and `retryable: false`.
- After the qualifying arrival check, a new completion must pass [`canTransitionPlannedNight(status, "completed")`](../lib/plan.ts).
  A refused transition returns `409 PLAN_CLOSED` with `retryable: false`.
  The memory store and both SQL overloads follow this rule.
  [`planEndedRefusesActionsMigrationEffective.test.ts`](../__tests__/planEndedRefusesActionsMigrationEffective.test.ts) checks SQL parity and completion replays.
- Completion writes the chosen ending, ending action, completion record, and terminal status atomically (Supabase RPC `complete_plan_atomic`). A completion without `endingSelection` is rejected.

**Safety invariant (#252):** the default/encouraged endings are `food` and `get_home`; `keep_going` exists but the product must never frame more drinking as success. Food terminals are late-food places, never pint-price pins (see §10).

### 5.5 Night feature contracts

The [README](../README.md#features) owns user instructions.
The [permission matrix](security/PERMISSION_MATRIX.md#cells) owns the private read and host-write permissions.
The routes resolve member capabilities through [the shared capability reader](../lib/planMemberCapability.ts).

#### Group night shortlists

The [README shortlist guide](../README.md#group-night-shortlist) owns the user flow, budget meanings and link lifecycle.
The [permission matrix](security/PERMISSION_MATRIX.md#cells) owns organiser and guest authority.

| Route | Request | Successful response |
| --- | --- | --- |
| `GET /api/plans/shortlist` | London `area` slug, optional `mood`, `pintLimit` in pounds and `anchor` venue id | `{ options }` with ranked candidates and price evidence |
| `POST /api/plans` with `shortlist` | `{ startTime, shortlist: { filters, venueIds, budgetLimitPence } }` | `201 { planId, created }` and the Plan member cookie |
| `GET /api/plans/:id/shortlist` | Plan member cookie or member bearer token | `{ shortlist, token, budgetLimitPence, expired }` |
| `POST /api/plans/:id/shortlist` | `{ venueId, startTime }` and Plan member authority | `{ shortlist, changed }` |
| `GET /api/invite/:token/vote` | Optional `x-invite-voter` browser identity | `{ shortlist }` |
| `POST /api/invite/:token/vote` | `{ venueId }` and required `x-invite-voter` | `{ shortlist, changed }` |

`filters` is the candidate query string. Creation accepts one to three distinct candidate ids and an optional integer outing budget in pence.
Creation requires the existing `Idempotency-Key` header or body `idempotencyKey`.
An unchanged retry replays the committed receipt before current candidate validation, even when price evidence changes.
Reusing that key with different filters, venue ids, budget or start time returns `409`.
The creation timestamp is provisional. Only confirmation sets the meeting time, writes the selected Plan stop and activates Night mode.

The [shortlist model](../lib/planShortlist.ts) owns view and mutation types.
Guest views return vote totals and the caller's choice, without voter hashes or organiser fields.
The server hashes `x-invite-voter`, which must contain 16 to 100 letters, digits or hyphens.
An unchanged vote or confirmation returns `changed: false`.
Expired links return `410`. Missing or revoked links return `404`. Votes after confirmation return `409`.
Malformed input returns `400`, refused organiser authority returns `403`, and backend failures return retryable `503`.
All responses use `no-store` and the shared public error envelope.

Creation, voting and confirmation each use a separate hashed-IP budget of 30 requests per minute, with fail-closed limiting and social freeze checks.
Migration `0275` creates service-role-only storage and atomic creation and mutation functions, with a [matching rollback](../supabase/migrations/rollback/20261125200000_0275_plan_shortlist_rollback.sql).
The memory backend follows the same transitions. Existing classic Plans still render when the shortlist table is absent.
The [tracking plan](analytics/TRACKING_PLAN.md#55-invites-crews-and-the-friend-graph) owns shortlist event meanings.

#### Crew status

`POST /api/plans/:id/presence` and open-crawl arrival use the service-role-only `set_crew_status` RPC in Supabase.
The RPC rejects revoked seats and, for account-bound seats, requires active social membership for the same Plan, seat and account.
Legacy token access cannot update a social crew's Plan.
After authority checks, a completed or abandoned Plan refuses every crew-status write without changing the seat.
An ending Plan still accepts status writes.

The private Plan endpoint returns `409 PLAN_CLOSED` with `retryable: false` when the Plan has ended.
Open-crawl arrival returns `409 SOCIAL_CREW_CONFLICT` for the same refusal.
The memory Plan store also refuses status writes on completed or abandoned Plans.
The [arrival contract](WRITE_SURFACE_CERTIFICATION.md#appapisocialcrewscrewidarrival-route-89) owns the open-crawl request and time window.

#### Grounded route proposals

`POST /api/plans/:id/proposals` accepts `groundingProof` and `operationKey` alongside the existing proposal fields.
An anchored Plan requires a valid generation proof for the exact stop order, operation and accepted first pub.
Unanchored legacy proposals may omit the proof. A submitted proof must pass verification.
The server stores proof metadata but omits the proof itself from public proposal responses.

Proposal creation and acceptance preserve the accepted first pub and every stop through the latest arrived or skipped position.
Acceptance rechecks the current route revision, proof expiry and proposal-specific evidence for required needs.
For proposals with a captured baseline, acceptance also compares the current start time and first stop with the proposal-time values. A mismatch returns `409` with code `PLAN_COLLAB_START_CHANGED` and leaves the proposal pending. Proposals created before the baseline migration have no baseline and bypass this comparison.
Only an explicit host decision saves the proposal and increments the route revision.
Creation, voting and decisions recheck live tokens and revocation inside their database transactions.
Presence values do not grant or remove proposal permission.
The [grounding checker](../lib/proposalGrounding.server.ts) and the proposal migrations own the signature and transaction checks.

#### Table signs

`GET/PUT/DELETE /api/plans/:id/beacon` returns a `PlanBeaconView`, defined in [the beacon model](../lib/planBeacon.ts).
`PUT` accepts `symbol`, `note`, `expectedRouteRevision` and `expectedArrivalId`.
`DELETE` requires the same revision and arrival identifiers.
The model owns the allowed symbols, note limit, expiry calculation and current-arrival rules.
Repeating an unchanged `PUT` preserves the original expiry.

The latest action must identify an arrival at the current route revision and venue, without an ambiguous timestamp.
Historical unstamped actions cannot establish a current arrival.
No current arrival exists after the scheduled night end or during ending, completed or abandoned states.
The database removes signs transactionally after a new action, route revision, ending or start-time change.
Clock-expired notes remain unreadable and are removed on the next authorised access.

Successful responses use `200`. Failures use `400`, `403`, `404`, `409`, `429` or `503` with a `PLAN_BEACON_*` code.
Every response is private and uses `no-store`.
Missing Plans and invalid member capabilities share the same `404` refusal.

#### Mystery presentation and clues

`GET/PUT /api/plans/:id/presentation` returns the fields in [the presentation model](../lib/planPresentation.ts), plus `ok: true`.
`PUT` requires `mysteryEnabled` and a positive `expectedRouteRevision` matching the current route.
Completed and abandoned Plans refuse setting changes. Missing settings default to disabled.
Failures use `400`, `403`, `409`, `429` or `503` with a `PLAN_PRESENTATION_*` code. Responses use `no-store`.
Reveals remain in session storage or temporary memory, scoped to the Plan, member, account session and route revision.
Stamped arrived and skipped stops derive their reveal from preserved venue identity across safe revisions.

Clues add no private API endpoint or stored progress.
After explicit enablement, [the clue client](../lib/planCluesClient.ts) reads public venues and adjacent walking legs.
The [selector and reviewed catalogue](../lib/planClues.ts) require genuine routed geometry near a sourced landmark.
Fallback geometry cannot supply clues.

#### Persistence and rollback

Migrations `0213`, `0214` and `0215` and their matching [rollbacks](../supabase/migrations/rollback/) define the durable contracts.
Migration `0213` adds nullable arrival bindings without backfilling historical actions.
Revert the application before rolling back these migrations.
Rollback removes table signs, mystery settings and proposal proof metadata, while retaining saved routes and proposals.
The captain controls migration application. The [proof record](https://github.com/Singularityszn/pubmax/blob/9ca837207f9bca5e8bba45dc967656d9d1bc7384/docs/proof/v1-night-features/README.md) records local checks, not production migration state.

---

## 6. `GET /api/night-areas` and `GET /api/night-areas/:slug`

**Status: IMPLEMENTED LOCALLY.** Keyless read of the [NightArea catalogue](#24-nightarea-catalogue).

### `GET /api/night-areas?city=<cityId>` (#252 shape)

```ts
// 200
type NightAreasListResponse = {
  cityId: CityId;
  areas: NightArea[];
};
```
- `400` if `city` missing/invalid; `404` if no areas for that city.

### `GET /api/night-areas/:slug` (`docs/plans/sol.md` shape)

```ts
// 200
type NightAreaDetailResponse = NightArea;
```
- `404` if `slug` is not a known `NightAreaSlug` (`isNightAreaSlug`).

Neither response serialises `routeReady`. Call `isNightAreaRouteReady(area, new Date())` at read time rather than storing its result. The [catalogue contract](#24-nightarea-catalogue) owns the review policy.

### Rate limit

**DEFERRED** on both pending an owner-approved public-read budget.

### Error envelope

Flat `PublicApiError`; routes retain the human-readable `error` string while adding stable `code` and `retryable` fields.

### Analytics

Codex: `district_catalogue_viewed`, `district_viewed { district, coverageStatus, demandWave }`, `district_route_blocked`, `district_route_ready_selected`, `route_ready_gate_failed`. #252 equivalent: `area_selected`. Prop values for these events are hard-allowlisted to catalogue identifiers/gate codes in `sanitizeEvent`.

### Keyless-mode behaviour

Fully public. Availability counts / coverage are visible without auth so first-time visitors can choose an area before sign-in (#252 "value before sign-in").

---

## 7. Shared flat public error envelope

The [JSON request body contract](rules/app-api-contract-and-rate-limits.md#json-request-bodies) owns object validation and its error codes.

**Canonical THE LOCAL shape** (`lib/apiError.ts`):

```ts
type PublicApiError = {
  error: string;
  code: string;
  retryable: boolean;
  details?: Record<string, unknown>;
};
export function publicApiError(error, code, status, options?): Response;
```

`error` remains a string for existing callers. New callers branch on `code`; `retryable` distinguishes a safe retry from a correction the person must make. Structured conflict/current-state payloads live under `details`. The legacy nested `apiError()` remains intentionally separate for Heritage compatibility and must not be introduced into THE LOCAL routes.

---

## 8. Analytics events

Registry: `lib/analyticsEvents.ts` (`ANALYTICS_EVENTS`), first-party, low-cardinality, no free-text/handles/coords (dropped by `sanitizeEvent`). BASELINE framework; new events IMPLEMENTED LOCALLY.

**Codex added (branch reality):** `night_description_submitted {area,daypart}`, `planned_night_status_changed {status}`, `planned_night_action {type}`, `planned_night_completed {ending}`, `pub_pal_adopted {pal}`, `pub_pal_summoned {surface}`, `pub_pal_memory_changed {action,category}`, `discovery_viewed {surface,daypart}`, `plan_invite_sent {channel}`, `plan_invite_opened {source}`, `crew_committed {source,participants}`, `account_claimed {source}`, `social_account_connected {provider,connectionType}`, `night_moment_saved {kind,visibility}`, `night_story_published {contributors,moments}`, `next_night_committed {windowDays,source}`, `draft_recovered {kind,surface}`, `guest_plan_participated {action}`, plus district events `district_catalogue_viewed`, `district_viewed`, `district_route_blocked`, `district_route_ready_selected`, `route_ready_gate_failed`.

**RESOLVED (§12.3): the shipped vocabulary wins, and #252's registry is amended to it.** An event that already emits keeps its shipped name; renaming one buys nothing and breaks every query built on it. This is the mapping, and it is the record rather than a proposal:

| #252 name | Shipped name |
| --- | --- |
| `activation_started` | `night_description_submitted` |
| `area_selected` | `district_viewed` |
| `companion_selected` | `pub_pal_adopted` |
| `recommendation_returned` | `plan_generated` |
| `recommendation_accepted` | `plan_accepted` (`planned_night_status_changed` for the status move) |
| `plan_shared` | `plan_invite_sent` |
| `plan_joined` | `crew_committed` / `guest_plan_participated` |

**#252 names that had no shipped equivalent stand as written.** A moment nothing ever emitted has no shipped name to keep, so §12.3's decision leaves #252's own name in place. Six landed with their emitters on 2026-09-05 (the split of #252, issue [#1522](https://github.com/Singularityszn/pubmax/issues/1522)):

| Event | Moment | Props |
| --- | --- | --- |
| `late_food_viewed` | The food ending's shortlist was shown, empty ones included | `resultBand` (`0` \| `1-3`) |
| `late_food_added` | A food ending really saved | `confidence` (`high` \| `medium` \| `low`) |
| `briefing_viewed` | The morning brief was on screen | `personalized`, `muted` (booleans) |
| `briefing_opened` | The brief was reached from its own notification | none |
| `voice_started` | A Pub Pal voice session connected | none |
| `recap_viewed` | A PUBLISHED recap was read | `visibility` (`public` \| `unlisted`) |

Three rules ride with those six. `recap_viewed` is NOT the private crew recap, which reports `memory_reviewed` and always has, because two names for one read would double every recap figure. `briefing_opened` depends on the landing marker in `lib/briefingArrival.ts`, which `broadcastDailyBrief` writes and `/today` reads. And each is one half of a ratio, so none of them is read on its own. `docs/analytics/TRACKING_PLAN.md` §5.11 owns the detail; `lib/analyticsEvents.ts` owns the props.

**Still unbuilt from #252's list:** `preferences_completed` and `return_prompt_opened`. Both belong to surfaces that do not exist, so neither has a registry entry: the sanitizer must know an event's shape before the first one arrives, and a registered name nothing sends reads zero forever (`docs/analytics/TRACKING_PLAN.md` §6).

---

## 9. `GET/PUT /api/me/night-profile`

Authenticated durable Night Profile, implemented with keyless browser parity.

```ts
type NightProfile = {
  version: 1;
  cityId: CityId;
  context: NightContext;
  briefingPreferences: { muteAll: boolean; mutedAreas: NightAreaSlug[]; mutedTopics: string[] };
  voicePreference: "off" | "tts" | "ptt";
  pubPalId: string | null;       // owned pub_pals.id only; name/species are never duplicated
  updatedAt: string;
  createdAt: string;
};
```

Contract requirements:
- `GET` returns `200 { profile: NightProfile | null }`; it requires verified auth and is always `no-store`.
- `PUT` body is `{ profile: NightProfileInput, expectedUpdatedAt: string | null }`. `null` is create-only; stale writes return `409 NIGHT_PROFILE_CONFLICT` with the current profile in `details`.
- The route validates that `pubPalId`, when present, belongs to the caller. Pal name/species stay canonical in `pub_pals`.
- The validated full device profile stays under `pubmaxx.night-profile.v1:device`. The separate `pubmaxx.night-profile-drink.v1:device` record stores only `cityId`, `zeroProof`, and `drinkCategory`. No coordinates, location history, voice content, secrets, or Pal memories are stored.
- The drink category remains device-only and does not sync across devices. [`nightProfileStore.ts`](../lib/nightProfileStore.ts) owns the durable field mapping. When the separate record is absent, `readDeviceNightDrink` accepts a validated legacy device-owned profile, including one without a source stamp. It rejects account-owned profiles. Before account mirroring replaces that legacy profile, `writeDeviceNightProfile` preserves only its drink fields in the separate record.
- Account mirroring refreshes the full profile, including the budget, and preserves the separate drink record. A local planning edit retains the full profile's ownership stamp. The [device identity rule](rules/lib-identity-accounts-and-sessions.md#the-signed-in-account-is-the-only-identity-authority-on-a-device) governs account cleanup. Regression coverage is in `__tests__/savedDrinkPreference.test.tsx` and `__tests__/pubmaxxAccountHubRecapClaim.test.tsx`.
- `writeDeviceNightContext` updates the separate drink record only when `drinkCategory` or `zeroProof` differs from the caller's previous context. Callers pass that context as `previousContext`. Without this argument, the comparison uses the stored full profile's context. Budget-only edits and generated Plan responses preserve the separate drink choice. Regression coverage is in `__tests__/planComposerRouteResult.test.tsx` and `__tests__/mobilePlanDrinkDefault.test.tsx`.
- Account Hub excludes `drinkCategory` from device/account conflict detection. Other differences still require an explicit "Bring this device" choice before import. "Keep account preferences" performs no account mutation and uses the same device mirroring path as import and save.
- Reads are limited to 60/minute and writes to 30/minute per verified user/IP.

---

## 10. `GET /api/late-food` — crawl-ending food terminals

**Status: IMPLEMENTED LOCALLY** (`app/api/late-food/route.ts`, `lib/lateFood.ts`). Keyless.

### Request (query params)

```text
GET /api/late-food?near=<area>&at=<iso>&fromLat=<lat>&fromLng=<lng>&tags=<csv>&limit=<n>
```
- `near` (or `area`): normalized via `normalizeLateFoodArea` (aliases `soho`/`piccadilly` → `piccadilly-soho`). Required. All 20 canonical Night Areas are accepted; areas without eligible evidence return zero terminals.
- `tags`: CSV, max 8, matched against `category` / `dietary` / name substring.
- `limit`: default and hard maximum `MAX_LATE_FOOD_HANDOFFS` (3, `lib/lateFood.ts`). A crawl ending offers a shortlist, not a directory; larger values clamp down rather than widen.
- `at`: optional ISO instant used to rank operator-evidenced weekly hours.
- `fromLat` and `fromLng`: optional pair for an estimate from the actual final route stop.

### Response `200`

```ts
type LateFoodTerminal = {
  id: string; name: string; area: LateFoodArea;
  category: "kebab" | "pizza" | "cafe" | "restaurant";
  dietary: Array<"vegan" | "vegetarian" | "gluten-free">;
  hours: { service: string; verifyOnNight: true; weekly: Record<string, unknown[]> };
  walkingDetour: { minutes: number | null; distanceKm: number | null; basis: string; note: string };
  provenance: { kind: "official_operator"; source: string; sourceUrl: string; observedAt: string; reviewedAt: string; expiresAt: string };
  anchor: { label: string; price: number; sourceUrl: string; observedAt: string };
  confidence: "high" | "medium" | "low";
  openAtRequestedTime: boolean | null;
};
type LateFoodApiSuccessResponse = {
  area: LateFoodArea;                 // canonical slug
  terminals: LateFoodTerminal[];      // ranked by walkingDetour.minutes asc (unknown last), capped at 3
  rankingSignals: string[];
  missingEvidence: string[];
};
```

### Errors

`400` uses the flat `PublicApiError` envelope. The compatibility payload `{ terminals: [] }` remains both top-level and in `details` for legacy clients.

### Invariants (#252, honoured)

- Records returned by `/api/late-food` remain modelled **separately** from the Venue Dataset: no `venueId`, pint prices, or pub amenities. `anchor` is one named, dated, operator-sourced dish price, never a pint price and never a menu. Hand-curated `kind: food` and `kind: restaurant` map pins are a separate discovery lane; their sourced item anchors are not pint prices, and they are excluded from Pint Drops.
- Unknown opening hours are **labelled** (`verifyOnNight: true`, `missingEvidence`), never assumed open.

### Rate limit

**DEFERRED.** No public-read budget has been approved.

### Deferred evidence

FSA hygiene and routed walking time are not asserted until a scheduled, permissible evidence source is available. The route returns fewer or zero choices rather than substituting competitor or unverified data.

---

## 11. Rate-limit + envelope coverage matrix

| Route | Method | Rate limit | Error envelope | Auth |
| --- | --- | --- | --- | --- |
| `/api/plans/generate` | POST | See [generation rate limit](#rate-limit) | flat `PublicApiError` | keyless |
| `/api/plans/anchor` | GET | ✅ `plan-anchor` (60/60s; hashed per client) | flat `PublicApiError` | keyless |
| `/api/plans/:id` | PATCH | ❌ deferred | flat `PublicApiError` | member token |
| `/api/plans/:id/actions` | POST | See §5 | flat `PublicApiError` | Plan member capability |
| `/api/plans/:id/complete` | POST/GET | ❌ deferred | flat `PublicApiError` | member token (POST) / public (GET) |
| `/api/night-areas` | GET | ❌ deferred | flat `PublicApiError` | keyless |
| `/api/night-areas/:slug` | GET | ❌ deferred | flat `PublicApiError` | keyless |
| `/api/late-food` | GET | ❌ deferred | flat `PublicApiError`; compatibility terminals top-level and in `details` | keyless |
| `/api/me/night-profile` | GET/PUT | ✅ 60/30 per minute | flat `PublicApiError` | Supabase Auth |

Existing shared limiter: `isLimited(localKey, durableKey, limit=8, windowMs=60_000, {failClosed?})` from `lib/pintDrops.ts`, with per-domain wrappers (e.g. `lib/lastRideRateLimit.ts`, `lib/roundsReadRateLimit.ts`). Reuse the wrapper pattern; do not invent a new limiter.

---

## 12. Owner decisions (resolved 2026-07-16) + remaining open questions

This section is the record. §0 repeats these decisions where the questions were first raised, so the two cannot be read differently.

**Decided by the owner:**

1. **Endpoint name — RESOLVED:** `/api/plans/generate` supersedes #252's `/api/companion/recommend`. The #252 path is a historical alias; do not build it.
2. **Error envelope — RESOLVED:** flat `PublicApiError` wins: `{ error, code, retryable, details? }`. The nested Heritage helper remains compatibility-only.
3. **Analytics registry - RESOLVED:** keep Codex's event names (already emitting; renaming buys nothing). #252's registry is amended to the shipped vocabulary; the §8 mapping table records the correspondence. A #252 name for a moment that never emitted has nothing to be renamed to and stands as written, which is how six of them landed on 2026-09-05 (§8).
4. **Product noun — RESOLVED:** "Pub Pal" wins over #252's "Companion" everywhere (UI, code, analytics).

**Still open:**

5. **Rate-limit budgets:** confirm budgets for read routes (night-areas, late-food) and member writes (PATCH, actions, complete). Plan generation follows the [generation rate-limit contract](#rate-limit).
6. **Late-food evidence expansion:** continue scheduled official/open-data acquisition; empty results are intentional until evidence passes validation.

---

*Updated against the local hardening implementation on 2026-07-16. The work remains local until exact-commit review and authorization. §0, §8 and §12 re-stated as resolved on 2026-09-05 (the split of #252, issue [#1522](https://github.com/Singularityszn/pubmax/issues/1522)): the decisions did not change, only the places that still asked them as questions.*
