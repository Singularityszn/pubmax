import { planCommunityCategory } from "@/lib/planDrinkServing";
import { cleanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import type { NightContext } from "@/lib/nightPlanning";
import {
  arbitratePlanDrafts,
  type DraftArbitrationConflict,
  type DraftArbitrationProvenance,
  type DraftArbitrationUrl,
} from "@/lib/planDraftArbitration";
import { PLAN_INTAKE_STORAGE_KEY, type ParsedPlanIntakeDraft } from "@/lib/planIntake";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import {
  PLAN_DRAFT_KEY,
  PLAN_DRAFT_V2_KEY,
  readPlanDraftEnvelope,
  writePlanDraftEnvelope,
  type ParsedPlanDraft,
  type StoredPlanDraft,
} from "@/lib/planDraft";
import {
  PLAN_ROUTE_DRAFT_KEY,
  PLAN_ROUTE_DRAFT_V2_KEY,
  readPlanRouteDraftEnvelope,
  writePlanRouteDraftEnvelope,
  type ParsedPlanRouteDraft,
} from "@/lib/planRouteDraft";
import { parsePlanningIntent, settlePlanningIntent, writePlanningIntent, type PlanningIntentInput, type PlanningIntentArea, type PlanningIntentSource, type PlanningIntentStorage, type PlanningIntentV1 } from "@/lib/planningIntent";
import { noteTabSave, tabHoldsDevicePlan } from "@/lib/planOwnerHold";
import { noteTabWrote, showTabPlan } from "@/lib/planSignIn";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import type { CityId } from "@/lib/cities";
import type { PlanTemplate } from "@/lib/planTemplates";
import type { RememberedArea } from "@/lib/nightPatches";

export { clearPersistedPlanDrafts } from "@/lib/planDraftStorage";

/**
 * L11 client glue between the L04 arbitration resolver and PlanComposer. It runs
 * arbitration BEFORE any product default is written, decides what accepted
 * context to show (so the composer never re-asks an already-answered area or
 * date), and keeps templates from silently overriding accepted geography. Every
 * function here is pure so the composer can compute hydration deterministically
 * across StrictMode double-invocation and duplicate tabs. The one exception is
 * `releaseAcceptedPlanContext`: releasing a held acceptance is an act, not a
 * derivation, so it writes.
 */

export type ComposerHydration = {
  /** True when persisted Plan context participates in this hydration. */
  active: boolean;
  /** Arbitration finished; the composer may now run its default-write effects. */
  defaultsMayWrite: boolean;
  title: string | null;
  creatorName: string | null;
  startsAt: string | null;
  acceptedVenueId: string | null;
  /**
   * The pub this composer is HOLDING as Stop 1, or null when it holds nothing.
   *
   * `acceptedVenueId` is not that question: arbitration also fills it from a
   * recovered Plan draft's own first stop (`plan-v2` / `plan-legacy`), which is
   * a pub the person routed to, never a pub they accepted. Everything that
   * refuses an edit - the Stop 1 lock, the route mutation, the stop rename -
   * reads THIS field, so a describe-first draft cannot silently lock its own
   * first stop and an acceptance that has lapsed cannot outlive itself.
   */
  heldVenueId: string | null;
  /** Acceptance source when the accepted Venue came from a trusted handoff. */
  acceptedSource: PlanningIntentSource | null;
  acceptedIntentAt: string | null;
  /** Exact accepted anchor for generation, when its source is known. */
  acceptedAnchor: {
    venueId: string;
    source: PlanningIntentSource;
    cityId: CityId | null;
    acceptedArea: PlanningIntentArea;
    startsAt: string | null;
    expiresAt: string | null;
  } | null;
  area: PlanningIntentArea;
  /** Show the accepted Venue/area/date summary before intake. */
  showAcceptedSummary: boolean;
  /** Area is already answered by acceptance/intake — do not re-ask it. */
  answeredArea: boolean;
  /** Date is already answered by acceptance/intake — do not re-ask it. */
  answeredDate: boolean;
  conflicts: DraftArbitrationConflict[];
  routePreview: ParsedPlanRouteDraft | null;
  routeProofPresent: boolean;
};

function isAcceptanceSource(source: DraftArbitrationProvenance): boolean {
  return source === "planning-intent"
    || source === "route-v2"
    || source === "route-legacy"
    || source === "explicit-url";
}

/** A field counts as "already answered" only when a real source, not a default, filled it. */
function isAnswered(source: DraftArbitrationProvenance): boolean {
  return source !== "default" && source !== "none";
}

export type ResolveComposerHydrationInput = {
  planDraft: ParsedPlanDraft | null;
  routeDraft: ParsedPlanRouteDraft | null;
  intakeDraft: ParsedPlanIntakeDraft | null;
  /** The live intent returned by the existing storage reader. */
  planningIntent: PlanningIntentV1 | null;
  rememberedArea: RememberedArea | null;
  url?: Partial<DraftArbitrationUrl> | null;
  lastAppliedOperationKey?: string | null;
};

export function resolveComposerHydration(input: ResolveComposerHydrationInput): ComposerHydration {
  const result = arbitratePlanDrafts({
    url: input.url ?? null,
    planDraft: input.planDraft,
    routeDraft: input.routeDraft,
    intakeDraft: input.intakeDraft,
    planningIntent: input.planningIntent,
    rememberedArea: input.rememberedArea,
    lastAppliedOperationKey: input.lastAppliedOperationKey,
  });

  const acceptedVenueId = result.acceptedVenueId.value;
  const draftAnchor = input.planDraft?.draft.acceptedAnchor?.venueId === acceptedVenueId
    ? input.planDraft.draft.acceptedAnchor
    : null;
  const provenance = result.acceptedVenueId.source;
  const { planningIntent } = input;
  const winningIntent = provenance === "planning-intent" ? planningIntent : null;
  const routeAnchorSource = provenance === "route-v2" || provenance === "route-legacy"
    ? result.routePreview?.value.anchorSource ?? null
    : null;
  const matchedRouteCity = planningIntent
    && planningIntent.acceptedVenueId === acceptedVenueId
    && planningIntent.source === routeAnchorSource
    ? planningIntent.cityId
    : null;
  const acceptedSource = draftAnchor?.source ?? winningIntent?.source ?? routeAnchorSource;
  const acceptedAnchor = acceptedVenueId && acceptedSource
    ? draftAnchor ?? {
        venueId: acceptedVenueId,
        source: acceptedSource,
        cityId: winningIntent?.cityId ?? matchedRouteCity,
        acceptedArea: winningIntent ? winningIntent.acceptedArea : result.area.value,
        startsAt: winningIntent ? winningIntent.startsAt : result.startsAt.value,
        expiresAt: winningIntent?.expiresAt ?? null,
      }
    : null;
  const heldVenueId = acceptedVenueId
    && (Boolean(draftAnchor) || isAcceptanceSource(result.acceptedVenueId.source))
    ? acceptedVenueId
    : null;
  const active = [input.planDraft, input.routeDraft, input.intakeDraft, input.planningIntent, acceptedVenueId].some(Boolean);
  return {
    active,
    defaultsMayWrite: result.hydration.defaultsMayWrite,
    title: result.title.source === "none" ? null : result.title.value,
    creatorName: result.creatorName.source === "none" ? null : result.creatorName.value,
    startsAt: result.startsAt.value,
    acceptedVenueId,
    heldVenueId,
    acceptedSource,
    acceptedIntentAt: winningIntent?.acceptedAt ?? null,
    acceptedAnchor,
    area: result.area.value,
    // Accepted context is visible for exactly the pub that is held, so the
    // panel, its release control and the Stop 1 lock cannot disagree.
    showAcceptedSummary: heldVenueId !== null,
    answeredArea: isAnswered(result.area.source),
    answeredDate: isAnswered(result.startsAt.source),
    conflicts: result.conflicts,
    routePreview: result.routePreview,
    routeProofPresent: result.routeProofPresent,
  };
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type AcceptedContextStorages = {
  /** Where PlanningIntent lives. Defaults to this browser's own storage. */
  intent?: PlanningIntentStorage | null;
  /** The instant the drafts are read against. Defaults to now. */
  now?: number;
  /** The Plan draft envelope's storage (sessionStorage in the browser). */
  planDraft?: DraftStorage | null;
  /** The route draft's storage (localStorage in the browser). */
  routeDraft?: DraftStorage | null;
};

function bestEffortRemove(
  storage: Pick<Storage, "removeItem"> | null | undefined,
  key: string,
): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // A denied storage must never block the way out of an acceptance.
  }
}

function dropPlanDraftAcceptance(
  storage: DraftStorage | null | undefined,
  now: number,
): void {
  if (!storage) return;
  try {
    const existing = readPlanDraftEnvelope(storage, now);
    if (!existing?.draft.acceptedAnchor) return;
    const withoutAcceptance: StoredPlanDraft = { ...existing.draft };
    delete withoutAcceptance.acceptedAnchor;
    if (!writePlanDraftEnvelope(withoutAcceptance, "manual", storage, now).v2) {
      bestEffortRemove(storage, PLAN_DRAFT_KEY);
      bestEffortRemove(storage, PLAN_DRAFT_V2_KEY);
    }
  } catch {
    // A denied storage must never block the way out of an acceptance.
  }
}

function dropRouteDraftAcceptance(
  storage: DraftStorage | null | undefined,
  now: number,
): void {
  if (!storage) return;
  try {
    const existing = readPlanRouteDraftEnvelope(storage, now);
    if (!existing?.value.anchorVenueId) return;
    const written = writePlanRouteDraftEnvelope({
      ...existing.value,
      anchorVenueId: null,
      anchorSource: null,
      outcome: "unanchored",
      groundingProof: null,
    }, "manual", storage, now);
    if (!written.v2) {
      bestEffortRemove(storage, PLAN_ROUTE_DRAFT_KEY);
      bestEffortRemove(storage, PLAN_ROUTE_DRAFT_V2_KEY);
    }
  } catch {
    // A denied storage must never block the way out of an acceptance.
  }
}

/**
 * Release a held acceptance: the pub stops being held, and the route stays.
 *
 * Releasing a HOLD is not discarding a ROUTE. Every Stop the person generated
 * stays exactly where it is, Stop 1 included - that row simply becomes as
 * editable as the others. What leaves with the hold is the anchor and the V2
 * grounding proof, because `POST /api/plans` refuses a proof with no anchor
 * (`PLAN_ANCHOR_REQUIRED`); a released night locks as an ordinary plan.
 *
 * What goes is the acceptance itself, and it lives in three places at once:
 * the PlanningIntent, the Plan draft's accepted anchor and the route draft's
 * anchored identity. All three go together, because dropping only the intent
 * would let the next hydration hold the same Stop 1 again, which is how
 * "released" would come back a moment later.
 */
export function releaseAcceptedPlanContext(
  storages: AcceptedContextStorages = {},
): void {
  settlePlanningIntent(
    "dismissed",
    storages.intent === undefined ? {} : { storage: storages.intent },
  );
  const now = storages.now ?? Date.now();
  dropPlanDraftAcceptance(storages.planDraft, now);
  dropRouteDraftAcceptance(storages.routeDraft, now);
}

export type ProvisionalStopSeed = {
  key: 1;
  venueId: string;
  venueName: string;
  alternatives: [];
};

type SeedStop = {
  venueId?: string | null;
  venueName?: string | null;
};

type SeedVenue = {
  id: string;
  name: string;
};

/**
 * What a surface calls the accepted Venue before the slim index has answered.
 * A raw id is never a name: `venue-uk-osm-123456` is what we call a row, and a
 * pin promoted out of the UK base layer is absent from the slim index for good,
 * so the id would have stood in that field permanently. Empty is the honest
 * value - the Stop input is the person's own to fill, and the resolve below
 * writes the real name the moment the index lands.
 */
export const UNRESOLVED_ACCEPTED_VENUE_NAME = "";

/** The neutral label a read-only summary prints while the name is unresolved. */
export const UNRESOLVED_ACCEPTED_VENUE_LABEL = "The pub you kept";

/**
 * What the held Stop 1 card prints while its name is unresolved. The venue may
 * not be a pub at all (the index only lists pubs), so the card does not say so.
 */
export const UNRESOLVED_ACCEPTED_STOP_LABEL = "Your chosen place";

/**
 * Seed the accepted Venue as one editable Stop 1 only when no saved Route or
 * Plan stops exist. The Venue id remains the accepted id; the display name is
 * resolved from the loaded Venue index when available, and stays empty rather
 * than falling back to the id when it is not.
 */
export function seedProvisionalStop1(input: {
  acceptedVenueId: string | null | undefined;
  venues?: ReadonlyArray<SeedVenue> | null;
  recoveredRouteStops?: ReadonlyArray<SeedStop> | null;
  recoveredPlanStops?: ReadonlyArray<SeedStop> | null;
}): ProvisionalStopSeed | null {
  const venueId = typeof input.acceptedVenueId === "string"
    ? input.acceptedVenueId.trim()
    : "";
  if (!venueId) return null;
  if ((input.recoveredRouteStops?.length ?? 0) > 0 || (input.recoveredPlanStops?.length ?? 0) > 0) {
    return null;
  }
  const indexed = input.venues?.find((venue) => venue.id.trim() === venueId);
  const venueName = indexed?.name.trim() || UNRESOLVED_ACCEPTED_VENUE_NAME;
  return {
    key: 1,
    venueId,
    venueName,
    alternatives: [],
  };
}

/**
 * Locking maps the L09 server outcomes to honest recovery copy. 422 means the
 * V2 grounding proof was missing, tampered, route-mismatched, or expired; 409
 * means the same operation key was replayed with a changed payload. The proof
 * is bound to that key, so either way only a refreshed route can lock.
 */
export function composerLockErrorFromResponse(status: number): string | null {
  return status === 422 || status === 409
    ? "Your route needs a refresh before you can lock it in. Rebuild the route and try again."
    : null;
}

export const ROUTE_NEEDS_REFRESH_STATUS = "The route needs refreshing before it can be locked.";

/**
 * A refused route (422) or a key already spent on other details (409) can
 * never lock as it is: the proof is bound to its key. The route waits for a
 * refresh, which brings a new proof and key, and the status line says so.
 * A 409 or a named mismatch means the request differs from the route that was
 * checked, so the night changed. Any other refusal, such as a check that ran
 * out, is not something the person did. Null for any other failure.
 */
export function lockRefusal(status: number, body: unknown): { cause: "changed" | "unchecked"; routeStatus: string } | null {
  if (status !== 422 && status !== 409) return null;
  const code = typeof body === "object" && body !== null ? (body as { code?: unknown }).code : null;
  const changed = status === 409 || (typeof code === "string" && code.endsWith("_MISMATCH"));
  return { cause: changed ? "changed" : "unchecked", routeStatus: ROUTE_NEEDS_REFRESH_STATUS };
}

export type AppliedTemplate = {
  title: string;
  conciergeQuery: string;
  /** When true the composer must not re-infer area from the seed query. */
  geographyLocked: boolean;
};

/**
 * Templates add mood/occasion context (title + concierge seed) but never
 * override accepted geography: when an area is already accepted, the composer
 * keeps it and does not re-derive one from the template's seed query text.
 */
export function applyTemplate(template: PlanTemplate, hasAcceptedGeography: boolean): AppliedTemplate {
  return {
    title: template.title,
    conciergeQuery: template.conciergeQuery,
    geographyLocked: hasAcceptedGeography,
  };
}

/** London service-time label for the accepted start, or null when unset/invalid. */
export function londonServiceDateLabel(startIso: string | null): string | null {
  if (!startIso) return null;
  const ms = Date.parse(startIso);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}

export function composerCreatePayload(input: {
  title: string;
  creatorName: string;
  startTime: string;
  cityId?: CityId | null;
  stops: ReadonlyArray<{ venueId: string; venueName: string; selectedDrinkPriceEvidence?: unknown }>;
  groundingProof?: string | null;
  planAnchor?: import("@/lib/plan").PlanAnchorMetadata | null;
  context?: NightContext | null;
}): Record<string, unknown> {
  return {
    title: input.title,
    creatorName: input.creatorName,
    startTime: input.startTime,
    ...(input.cityId ? { cityId: input.cityId } : {}),
    stops: input.stops.map(({ venueId, venueName, selectedDrinkPriceEvidence }) => {
      const evidence = cleanSelectedDrinkPriceEvidence(selectedDrinkPriceEvidence);
      return {
        venueId,
        venueName,
        ...(evidence && evidence.category === planCommunityCategory(input.context)
          ? { selectedDrinkPriceEvidence: evidence } : {}),
      };
    }),
    ...(input.groundingProof ? { groundingProof: input.groundingProof } : {}),
    ...(input.planAnchor ? { anchor: input.planAnchor } : {}),
    ...(input.context ? { context: input.context } : {}),
  };
}

export const COMPOSER_OWNERSHIP_CHANGED = "The saved planning request changed. Reload the plan before continuing.";

export function assertComposerOwnership(owned: boolean): void {
  if (!owned) throw new Error(COMPOSER_OWNERSHIP_CHANGED);
}

export type ComposerRequestOwner = {
  identity: ComposerHydration["acceptedAnchor"];
  session: Record<string, string | null | undefined> | null;
  local: Record<string, string | null | undefined> | null;
  pendingMapIntent?: string;
  /** The page hides these records, for example a route in another city. They are not the reader's until a save here replaces them. */
  hidden?: boolean;
  /** The local records behind a request that the page shows instead of them. A save here takes its record off the list. */
  unseen?: readonly string[];
};

/** A request in this tab can show in place of the route on the device, which another guest can have made. */
export function recordsBehindRequest(stored: readonly SeedStop[] | undefined, shown: readonly SeedStop[] | undefined, showsAnswers: boolean): string[] {
  const identity = (stops: readonly SeedStop[] = []) => JSON.stringify(stops.map(({ venueId, venueName }) => venueId || venueName));
  if (!stored?.length || identity(stored) === identity(shown)) return [];
  return [PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, ...(showsAnswers ? [] : [PLAN_INTAKE_STORAGE_KEY])];
}

export function readComposerAcceptanceRecords(): Omit<ComposerRequestOwner, "identity"> {
  function read(storage: Storage | null, keys: string[]): Record<string, string | null | undefined> | null {
    if (!storage) return null;
    return Object.fromEntries(keys.map((key) => {
      try { return [key, storage.getItem(key)]; } catch { return [key, undefined]; }
    }));
  }
  return {
    session: read(safeSessionStorage(), [PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, PLANNING_INTENT_STORAGE_KEY]),
    local: read(safeLocalStorage(), [PLAN_INTAKE_STORAGE_KEY, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]),
  };
}

export function ownsAcceptance(owner: ComposerRequestOwner | null, pendingIntent?: string): boolean {
  if (!owner) return true;
  // The device's half belongs to the Plan in front there, so a tab with another Plan leaves it alone.
  if (!tabHoldsDevicePlan(safeLocalStorage(), safeSessionStorage())) return false;
  const current = readComposerAcceptanceRecords();
  const rawIntent = current.session?.[PLANNING_INTENT_STORAGE_KEY];
  const intent = rawIntent ? parsePlanningIntent(rawIntent) : null;
  if (intent && owner.identity && rawIntent !== pendingIntent && rawIntent !== owner.pendingMapIntent) {
    const anchor = owner.identity;
    if (anchor.venueId !== intent.acceptedVenueId || anchor.source !== intent.source
      || anchor.cityId !== intent.cityId || anchor.startsAt !== intent.startsAt
      || anchor.expiresAt !== intent.expiresAt
      || JSON.stringify(anchor.acceptedArea) !== JSON.stringify(intent.acceptedArea)) return false;
  }
  return (["session", "local"] as const).every((scope) => {
    const expected = owner[scope];
    const stored = current[scope];
    return expected === null || stored !== null
      && Object.entries(expected).every(([key, value]) => stored[key] === value);
  });
}

export function composerAcceptanceStorage(
  storage: Storage | null,
  owner: ComposerRequestOwner | null,
  scope: "session" | "local",
): Storage | null {
  if (!storage || !owner) return storage;
  function write(key: string, value: string | null) {
    if (!ownsAcceptance(owner)) throw new Error(COMPOSER_OWNERSHIP_CHANGED);
    const changed = scope === "local" && storage!.getItem(key) !== value;
    if (scope === "local") noteTabSave(safeLocalStorage(), safeSessionStorage(), key, value);
    if (value === null) storage!.removeItem(key);
    else storage!.setItem(key, value);
    const expected = owner![scope];
    if (expected && Object.hasOwn(expected, key) && storage!.getItem(key) === value) expected[key] = value;
    if (scope === "local") {
      noteTabWrote(safeSessionStorage(), key, value);
      owner!.unseen = owner!.unseen?.filter((item) => item !== key);
    }
    if (!owner!.hidden) showTabPlan(safeLocalStorage(), safeSessionStorage(), owner!.local, changed, owner!.unseen);
  }
  return {
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => write(key, value),
    removeItem: (key) => write(key, null),
    key: (index) => storage.key(index),
    get length() { return storage.length; },
    clear: () => { throw new Error("Clear individual planning records instead."); },
  };
}

export function releasedAcceptanceStatus(input: { venueName: string | null }): string {
  const pub = input.venueName?.trim() || "this pub";
  return `Released ${pub}. Stop 1 is yours to change.`;
}

export function replaceConflictingComposerRecords(owner: ComposerRequestOwner | null, keepRoute: boolean): boolean {
  if (!ownsAcceptance(owner)) return false;
  const session = composerAcceptanceStorage(safeSessionStorage(), owner, "session");
  const local = composerAcceptanceStorage(safeLocalStorage(), owner, "local");
  if ((owner?.session && !session) || (owner?.local && !local)) return false;
  try {
    session?.removeItem(PLANNING_INTENT_STORAGE_KEY);
    local?.removeItem(PLAN_INTAKE_STORAGE_KEY);
    if (!keepRoute) {
      local?.removeItem(PLAN_ROUTE_DRAFT_KEY);
      local?.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
    }
    if (owner?.hidden) {
      owner.hidden = false;
      showTabPlan(safeLocalStorage(), safeSessionStorage(), owner.local, true);
    }
    return ownsAcceptance(owner);
  } catch { return false; }
}

export function startRepeatNight(intent: PlanningIntentInput, confirmReplace: () => boolean) {
  const owner = { ...readComposerAcceptanceRecords(), identity: null };
  const session = composerAcceptanceStorage(safeSessionStorage(), owner, "session");
  const local = composerAcceptanceStorage(safeLocalStorage(), owner, "local");
  const records = [...Object.values(owner.session ?? {}), ...Object.values(owner.local ?? {})];
  if (!session || records.includes(undefined)) throw new Error("Cannot read the saved plan");
  if (records.some(Boolean) && !confirmReplace()) return false;
  if (!writePlanningIntent(intent, { storage: session })) throw new Error("Cannot save pub");
  for (const key of [PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY]) {
    if (owner.session?.[key]) session.removeItem(key);
  }
  for (const key of [PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, PLAN_INTAKE_STORAGE_KEY]) {
    if (owner.local?.[key]) local?.removeItem(key);
  }
  return true;
}
