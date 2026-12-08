import "server-only";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";

import { memoryPlans, planMemory, type MemoryMember, type MemoryPlan, type StoredCompletion } from "@/lib/planMemory.server";
import { cleanPlanUsualDrink } from "@/lib/planUsualDrink";
import { clearMemoryPlanLiveLocation, memoryPlanLiveLocations, memoryPlanLiveLocationStops } from "@/lib/planLiveLocationMemory";
import { cleanCrewName, CREW_MAX_MEMBERS, isCrewPresenceStatus, type CrewMemberDTO, type CrewPresenceStatus } from "@/lib/crew";
import { canTransitionPlannedNight, cleanCreatePlan, cleanEndingSelection, isPlanId, type CleanPlanInput, type CrawlEnding, type CreatePlanInput, type EndingSelection, type PlanActionDTO, type PlanAnchorMetadata, type PlanCompletionDTO, type PlanDTO, type PlanMemberRole, type PlannedNightStatus, type PlanState, type PlanStopDTO } from "@/lib/plan";
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";
import type { NightContext, PlanEditDetails } from "@/lib/nightPlanning";
import { contextWithPlanDetails, planWithStoredDetails, storedNightContext } from "@/lib/planEditMetadata";
import { isMissingDatabaseFunction, selectStore } from "@/lib/storeBackend";
export { isMissingDatabaseFunction } from "@/lib/storeBackend";
import { hashActor, isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";
import { isPlanStopCount } from "@/lib/planStopCount";
import { cleanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import { PLAN_SHORTLIST_TTL_MS, transitionShortlist, type ShortlistMutation, type ShortlistOption } from "@/lib/planShortlist";
import { proposalPreservesNight } from "@/lib/slidingDoors";
import type { Json } from "@/types/database";

const PLANS = "plans";
const STOPS = "plan_stops";
const MEMBERS = "plan_crew_members";
const ACTIONS = "plan_actions";
const COMPLETIONS = "plan_completions";
const PLAN_COMPLETION_SELECT = "id,plan_id,ending,terminal_venue_id,ending_selection,final_pint_drop_id,route_revision,route_snapshot,qualifying_arrival_action_id,qualifying_arrival_stop_position,qualifying_arrival_at,completed_at";

export type PlanWriteError = "invalid" | "arrival_required" | "not_found" | "full" | "forbidden" | "conflict" | "closed" | "account_conflict" | "error";
export type PlanCreateResult = { ok: true; plan: PlanState; memberToken: string; role: "host"; created: boolean } | { ok: false; error: PlanWriteError };
export type PlanJoinResult = { ok: true; plan: PlanState; memberToken: string; role: "guest"; collaborationAuthorized: boolean } | { ok: false; error: PlanWriteError };
export type MemoryPlanInviteMembershipResult =
  | ({ ok: true; memberId: string } & Extract<PlanJoinResult, { ok: true }>)
  | Extract<PlanJoinResult, { ok: false }>;
export type PlanPresenceResult = { ok: true; plan: PlanState } | { ok: false; error: PlanWriteError };
export type PlanUpdateResult = PlanPresenceResult;
export type PlanCompletionResult =
  | { ok: true; plan: PlanState; completion: PlanCompletionDTO; created: boolean }
  | { ok: false; error: PlanWriteError };

export type PlanCreateOptions = {
  idempotencyKey?: string;
  groundingProofDigest?: string;
  /** Canonical submitted intent before mutable server price evidence is resolved. */
  idempotencyStops?: CleanPlanInput["stops"];
  /** Who saves the Plan, in place of the creator name, which a handle rename changes between a retry and its first try. */
  idempotencyCreator?: string;
  /** Grounded anchor metadata (§3.3). Present only for anchored generation. */
  anchor?: PlanAnchorMetadata;
  shortlist?: { options: ShortlistOption[]; requestHash: string };
};

/**
 * What a plan read really answered.
 *
 * `get` collapses three outcomes into `null`, and the page above it turns a
 * null into `notFound()`, so a store we could not reach told a reader "This
 * plan has closed" over a plan that is perfectly alive (PlanAstra, section
 * 2.4). A read we could not RUN is a fact about us, never a fact about the
 * plan, so it is its own answer and the surface words it as one.
 */
export type PlanReadResult =
  | { status: "found"; state: PlanState }
  | { status: "absent" }
  | { status: "unavailable" };

export type PlanStore = {
  create(input: CreatePlanInput, options?: PlanCreateOptions): Promise<PlanCreateResult>;
  /** Three-way. Prefer this wherever an absence is worded to a reader. */
  read(id: string): Promise<PlanReadResult>;
  /** Found or not, for callers that already treat both absences alike. */
  get(id: string): Promise<PlanState | null>;
  join(id: string, name: unknown, options?: { collaborationAuthorized?: boolean; idempotencyKey?: string; userId?: string }): Promise<PlanJoinResult>;
  updatePresence(id: string, memberToken: unknown, status: unknown): Promise<PlanPresenceResult>;
  /** The caller's own usual drink for the round forecast (review item B6). Their seat only. */
  updateUsualDrink(id: string, memberToken: unknown, drink: unknown): Promise<PlanPresenceResult>;
  update(id: string, memberToken: unknown, update: { status?: PlannedNightStatus; context?: NightContext; editDetails?: PlanEditDetails; stops?: PlanStopDTO[]; expectedRouteRevision?: number; groundedUpgrade?: boolean }): Promise<PlanUpdateResult>;
  addAction(id: string, memberToken: unknown, action: { type: PlanActionDTO["type"]; stopPosition?: number; ending?: CrawlEnding; idempotencyKey?: string; expectedRouteRevision?: number; venueId?: string }): Promise<PlanUpdateResult>;
  getCompletion(id: string): Promise<PlanCompletionDTO | null>;
  complete(id: string, memberToken: unknown, input: { expectedRouteRevision: number; ending: CrawlEnding; terminalVenueId?: string; endingSelection: EndingSelection }): Promise<PlanCompletionResult>;
};

export function hashPlanMemberToken(token: string): string {
  const salt = process.env.PLAN_MEMBER_TOKEN_SALT ?? process.env.ACTOR_HASH_SALT ?? "pubmax-plan-member";
  return createHash("sha256").update(`${salt}:${token}`).digest("hex");
}

export function isPlanIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && value.trim().length >= 8 && value.trim().length <= 120;
}

export function planIdempotencyDigest(scope: string, key: string): string {
  const salt = process.env.PLAN_IDEMPOTENCY_SECRET ?? process.env.RATE_LIMIT_SALT ?? process.env.PLAN_MEMBER_TOKEN_SALT ?? "pubmax-plan-idempotency";
  return createHmac("sha256", salt).update(`${scope}:${key.trim()}`).digest("hex");
}

export function planAccountMemberToken(planId: string, userId: string): string {
  return planIdempotencyDigest(`plan-account-member:${planId}`, userId);
}

export function planIdempotentUuid(scope: string, key: string): string {
  const value = planIdempotencyDigest(scope, key).slice(0, 32).split("");
  value[12] = "4";
  value[16] = ((Number.parseInt(value[16]!, 16) & 0x3) | 0x8).toString(16);
  const hex = value.join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function planRequestDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/**
 * Confirm anchor metadata is consistent with the submitted Stops: an anchor-only
 * outcome is exactly one Stop, a route outcome is any listed count, and either way
 * the accepted anchor Venue is Stop 1.
 */
function validatedCreateAnchor(
  clean: CleanPlanInput,
  anchor: PlanAnchorMetadata | undefined,
): PlanAnchorMetadata | undefined | "invalid" {
  if (!anchor) return undefined;
  const expectedStops = anchor.outcome === "route" ? clean.stops.length : 1;
  if (anchor.outcome === "route" && !isPlanStopCount(expectedStops)) return "invalid";
  if (clean.stops.length !== expectedStops) return "invalid";
  if (clean.stops[0]?.venueId !== anchor.venueId) return "invalid";
  return anchor;
}

/**
 * Fold the grounding proof and anchor into the idempotency request hash so a
 * replay with a different proof or anchor is a conflict, while a plain create
 * (no proof, no anchor) keeps its historical hash exactly.
 */
function createRequestHash(clean: CleanPlanInput, options: PlanCreateOptions): string {
  if (options.shortlist) return options.shortlist.requestHash;
  const stableStops = options.idempotencyStops ?? clean.stops;
  const creatorName = options.idempotencyCreator ?? clean.creatorName;
  const plan = clean.context
    ? { ...clean, creatorName, stops: stableStops }
    : {
        title: clean.title,
        startTime: clean.startTime,
        creatorName,
        stops: stableStops,
      };
  if (!options.groundingProofDigest && !options.anchor) return planRequestDigest(plan);
  return planRequestDigest({
    plan,
    ...(options.groundingProofDigest ? { groundingProofDigest: options.groundingProofDigest } : {}),
    ...(options.anchor ? { anchor: options.anchor } : {}),
  });
}

function planFromRow(row: Record<string, unknown>): PlanDTO {
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    startTime: String(row.start_time),
    createdAt: String(row.created_at),
    routeRevision: Number(row.route_revision ?? 1),
    status: (row.status as PlannedNightStatus) ?? "draft",
    anchorVenueId: typeof row.anchor_venue_id === "string" ? row.anchor_venue_id : null,
    anchorSource: typeof row.anchor_source === "string" ? row.anchor_source as PlanDTO["anchorSource"] : null,
    outcome: typeof row.plan_outcome === "string" ? row.plan_outcome as PlanDTO["outcome"] : null,
    routeReadyAt: typeof row.route_ready_at === "string" ? row.route_ready_at : null,
  };
}

function completionFromRow(row: Record<string, unknown>): PlanCompletionDTO {
  const snapshot = Array.isArray(row.route_snapshot) ? row.route_snapshot : [];
  return {
    id: String(row.id),
    planId: String(row.plan_id),
    ending: row.ending as CrawlEnding,
    terminalVenueId: typeof row.terminal_venue_id === "string" ? row.terminal_venue_id : null,
    endingSelection: cleanEndingSelection(row.ending_selection, row.ending as CrawlEnding),
    finalPintDropId: typeof row.final_pint_drop_id === "string" ? row.final_pint_drop_id : null,
    routeRevision: Number(row.route_revision ?? 1),
    routeSnapshot: snapshot.map((stop) => stopFromRow({
      venue_id: (stop as Record<string, unknown>).venueId,
      venue_name: (stop as Record<string, unknown>).venueName,
      position: (stop as Record<string, unknown>).position,
      selected_drink_price_evidence: (stop as Record<string, unknown>).selectedDrinkPriceEvidence,
    })).sort((a, b) => a.position - b.position),
    qualifyingArrival:
      typeof row.qualifying_arrival_action_id === "string"
      && typeof row.qualifying_arrival_stop_position === "number"
      && typeof row.qualifying_arrival_at === "string"
        ? {
            actionId: row.qualifying_arrival_action_id,
            stopPosition: row.qualifying_arrival_stop_position,
            arrivedAt: row.qualifying_arrival_at,
          }
        : null,
    completedAt: String(row.completed_at),
  };
}

function cleanReplacementStops(stops: PlanStopDTO[] | undefined): PlanStopDTO[] | null {
  if (!stops || !isPlanStopCount(stops.length)) return null;
  if (new Set(stops.map((stop) => canonicalBundledVenueId(stop.venueId))).size !== stops.length) return null;
  if (stops.some((stop, position) => !stop.venueId || !stop.venueName || stop.position !== position)) return null;
  return stops.map((stop) => ({ ...stop }));
}

function routeRevisionOf(plan: PlanDTO): number {
  return typeof plan.routeRevision === "number" && Number.isInteger(plan.routeRevision) && plan.routeRevision >= 1
    ? plan.routeRevision
    : 1;
}

function stopFromRow(row: Record<string, unknown>): PlanStopDTO {
  const selectedDrinkPriceEvidence = cleanSelectedDrinkPriceEvidence(row.selected_drink_price_evidence);
  return {
    venueId: String(row.venue_id),
    venueName: String(row.venue_name),
    position: Number(row.position),
    ...(selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence } : {}),
  };
}

async function revalidatePlanStops(stops: PlanStopDTO[]): Promise<PlanStopDTO[]> {
  if (!stops.some((stop) => stop.selectedDrinkPriceEvidence)) return stops;
  const { revalidateSavedDrinkEvidence } = await import("@/lib/planSelectedDrinkPriceEvidence.server");
  return revalidateSavedDrinkEvidence(stops);
}

async function revalidateCompletion(completion: PlanCompletionDTO): Promise<PlanCompletionDTO> {
  return { ...completion, routeSnapshot: await revalidatePlanStops(completion.routeSnapshot) };
}

function memberFromRow(row: Record<string, unknown>): CrewMemberDTO {
  const usualDrink = cleanPlanUsualDrink(row.usual_drink);
  return {
    id: String(row.id),
    name: String(row.name),
    status: row.status as CrewPresenceStatus,
    joinedAt: String(row.joined_at),
    updatedAt: String(row.updated_at),
    ...(usualDrink ? { usualDrink } : {}),
  };
}

/**
 * The crew read, with the usual drink when migration 0211 is applied. A deploy
 * that runs ahead of the apply reads the crew without it (42703, the stops
 * read's idiom below), so the plan still opens and the round forecast stays
 * off until the column exists.
 */
async function readCrewRows(id: string) {
  const admin = requireSupabaseAdmin();
  const result = await admin.from(MEMBERS).select("id,name,status,joined_at,updated_at,usual_drink")
    .eq("plan_id", id)
    .is("membership_revoked_at", null)
    .order("joined_at").order("id");
  if (result.error?.code !== "42703") return result;
  return admin.from(MEMBERS).select("id,name,status,joined_at,updated_at")
    .eq("plan_id", id)
    .is("membership_revoked_at", null)
    .order("joined_at").order("id");
}

async function readActionRows(id: string) {
  const admin = requireSupabaseAdmin();
  const read = await admin.from(ACTIONS).select("id,type,stop_position,ending,created_at,route_revision,venue_id").eq("plan_id", id).order("created_at");
  if (read.error?.code !== "42703") return read;
  return admin.from(ACTIONS).select("id,type,stop_position,ending,created_at").eq("plan_id", id).order("created_at");
}

async function readSupabasePlanState(
  id: string,
  socialOwnerAccountId: string | null,
): Promise<PlanState | null> {
  const admin = requireSupabaseAdmin();
  let planQuery = admin.from(PLANS)
    .select("id,title,start_time,created_at,status,route_revision,night_context,ending,anchor_venue_id,anchor_source,plan_outcome,route_ready_at,social_owner_account_id")
    .eq("id", id);
  planQuery = socialOwnerAccountId === null
    ? planQuery.is("social_owner_account_id", null)
    : planQuery.eq("social_owner_account_id", socialOwnerAccountId);
  const { data: planRow, error } = await planQuery.maybeSingle();
  if (error) throw new Error(error.message);
  if (!planRow) return null;
  const readStops = async () => {
    const result = await admin.from(STOPS)
      .select("venue_id,venue_name,position,selected_drink_price_evidence")
      .eq("plan_id", id).order("position");
    if (result.error?.code !== "42703") return result;
    return admin.from(STOPS).select("venue_id,venue_name,position")
      .eq("plan_id", id).order("position");
  };
  const [
    { data: stopRows, error: stopsError },
    { data: memberRows, error: membersError },
    { data: actionRows, error: actionsError },
  ] = await Promise.all([
    readStops(),
    readCrewRows(id),
    readActionRows(id),
  ]);
  if (stopsError || membersError || actionsError) {
    throw new Error(stopsError?.message ?? membersError?.message ?? actionsError?.message);
  }
  const rawContext = (planRow as Record<string, unknown>).night_context;
  return {
    plan: planWithStoredDetails(planFromRow(planRow as Record<string, unknown>), rawContext),
    stops: await revalidatePlanStops((stopRows ?? []).map((row) => stopFromRow(row as Record<string, unknown>))),
    crew: socialOwnerAccountId === null
      ? (memberRows ?? []).map((row) => memberFromRow(row as Record<string, unknown>))
      : [],
    context: storedNightContext(rawContext),
    actions: (actionRows ?? []).map((row) => ({
      id: String(row.id),
      type: row.type as PlanActionDTO["type"],
      stopPosition: row.stop_position as number | null,
      ending: row.ending as CrawlEnding | null,
      createdAt: String(row.created_at),
      ...("route_revision" in row && typeof row.route_revision === "number" ? { routeRevision: row.route_revision } : {}),
      ...("venue_id" in row && typeof row.venue_id === "string" ? { venueId: row.venue_id } : {}),
    })),
    ending: (planRow as Record<string, unknown>).ending as CrawlEnding | null ?? null,
  };
}

export const supabasePlanStore: PlanStore = {
  async create(input, options = {}) {
    const clean = cleanCreatePlan(input);
    if (!clean) return { ok: false, error: "invalid" };
    const anchor = validatedCreateAnchor(clean, options.anchor);
    if (anchor === "invalid") return { ok: false, error: "invalid" };
    const key = isPlanIdempotencyKey(options.idempotencyKey) ? options.idempotencyKey.trim() : randomUUID();
    const keyHash = planIdempotencyDigest("plan-create-key", key);
    const requestHash = createRequestHash(clean, options);
    const id = planIdempotentUuid("plan-create-id", key);
    const memberToken = planIdempotencyDigest("plan-create-token", key);
    const memberId = planIdempotentUuid("plan-create-member", key);
    const joinedAt = new Date().toISOString();
    try {
      const admin = requireSupabaseAdmin();
      const createArgs = {
        p_id: id,
        p_title: clean.title,
        p_start_time: clean.startTime,
        p_stops: clean.stops,
        p_member_id: memberId,
        p_member_name: clean.creatorName,
        p_token_hash: hashPlanMemberToken(memberToken),
        p_joined_at: joinedAt,
        p_idempotency_key_hash: keyHash,
        p_request_hash: requestHash,
        // Anchor metadata is additive; the RPC stamps route_ready_at = created_at
        // for a grounded route and leaves it null for anchor-only.
        p_anchor_venue_id: anchor?.venueId ?? null,
        p_anchor_source: anchor?.source ?? null,
        p_outcome: anchor?.outcome ?? null,
      };
      const { p_stops, p_anchor_venue_id, p_anchor_source, p_outcome, ...commonArgs } = createArgs;
      let { data, error } = options.shortlist
        ? await admin.rpc("create_plan_shortlist_atomic", { ...commonArgs, p_options: options.shortlist.options, p_context: clean.context })
        : await admin.rpc("create_plan_with_context_idempotent_atomic", {
          ...commonArgs, p_stops, p_anchor_venue_id, p_anchor_source, p_outcome, p_context: clean.context,
        });
      if (!options.shortlist && error && isMissingDatabaseFunction(error)) {
        // Migration 0106 has not been applied yet. Creating the Plan without
        // its Night Context beats refusing every Plan creation on the site,
        // and the composer writes the context it holds straight afterwards
        // through PATCH /api/plans/[id] once it sees the created Plan came
        // back without one. Only a missing FUNCTION may take this path: a
        // genuine write failure must stay a refusal.
        console.warn("[plans] create context RPC missing; creating without night context");
        ({ data, error } = await admin.rpc("create_plan_idempotent_atomic", createArgs));
      }
      if (error) throw new Error(error.message);
      if (data === "conflict") return { ok: false, error: "conflict" };
      if (data !== "created" && data !== "replayed") return { ok: false, error: "error" };
      const plan = await this.get(id);
      return plan ? { ok: true, plan, memberToken, role: "host", created: data === "created" } : { ok: false, error: "error" };
    } catch (error) {
      console.error("[plans] create failed:", error instanceof Error ? error.message : error);
      return { ok: false, error: "error" };
    }
  },

  async read(id) {
    if (!isPlanId(id)) return { status: "absent" };
    try {
      const state = await readSupabasePlanState(id, null);
      return state ? { status: "found", state } : { status: "absent" };
    } catch (error) {
      console.error("[plans] read failed:", error instanceof Error ? error.message : error);
      return { status: "unavailable" };
    }
  },

  async get(id) {
    const result = await this.read(id);
    return result.status === "found" ? result.state : null;
  },

  async join(id, rawName, options = {}) {
    const name = cleanCrewName(rawName);
    if (!isPlanId(id) || !name) return { ok: false, error: "invalid" };
    const lookup = await planStateResult(id);
    if (!lookup.ok) return { ok: false, error: "error" };
    const current = lookup.plan;
    if (!current) return { ok: false, error: "not_found" };
    const key = isPlanIdempotencyKey(options.idempotencyKey) ? options.idempotencyKey.trim() : randomUUID();
    const userId = typeof options.userId === "string" ? options.userId.trim() : "";
    const keyHash = planIdempotencyDigest(`plan-join-key:${id}`, key);
    const requestHash = planRequestDigest({
      name,
      collaborationAuthorized: options.collaborationAuthorized === true,
      ...(userId ? { userId } : {}),
    });
    const memberToken = userId ? planAccountMemberToken(id, userId) : planIdempotencyDigest(`plan-join-token:${id}`, key);
    const memberId = planIdempotentUuid(`plan-join-member:${id}`, key);
    const joinedAt = new Date().toISOString();
    try {
      const admin = requireSupabaseAdmin();
      const joinArgs = {
        p_plan_id: id,
        p_member_id: memberId,
        p_member_name: name,
        p_token_hash: hashPlanMemberToken(memberToken),
        p_joined_at: joinedAt,
        p_can_collaborate: options.collaborationAuthorized === true,
        p_idempotency_key_hash: keyHash,
        p_request_hash: requestHash,
      };
      const { data, error } = await admin.rpc(userId
        ? "join_plan_account_seat_atomic"
        : "join_plan_idempotent_atomic", {
        ...joinArgs,
        ...(userId ? { p_user_id: userId, p_submitter_hash: hashActor(`account:${userId}`),
          p_previous_token_hash: hashPlanMemberToken(planIdempotencyDigest(`plan-join-token:${id}`, key)) } : {}),
      });
      if (error) throw new Error(error.message);
      if (data === "full") return { ok: false, error: "full" };
      if (data === "conflict") return { ok: false, error: "conflict" };
      if (data === "account_conflict") return { ok: false, error: "account_conflict" };
      if (data === "not_found") return { ok: false, error: "not_found" };
      if (data !== "joined" && data !== "replayed") return { ok: false, error: "error" };
      const plan = await this.get(id);
      return plan ? { ok: true, plan, memberToken, role: "guest", collaborationAuthorized: options.collaborationAuthorized === true } : { ok: false, error: "error" };
    } catch (error) {
      console.error("[plans] join failed:", error instanceof Error ? error.message : error);
      return { ok: false, error: "error" };
    }
  },

  async updatePresence(id, rawToken, rawStatus) {
    if (!isPlanId(id) || typeof rawToken !== "string" || !isCrewPresenceStatus(rawStatus)) {
      return { ok: false, error: "invalid" };
    }
    const lookup = await planStateResult(id);
    if (!lookup.ok) return { ok: false, error: "error" };
    if (!lookup.plan) return { ok: false, error: "not_found" };
    try {
      const { data, error } = await requireSupabaseAdmin().rpc("set_crew_status", {
        p_plan_id: id,
        p_status: rawStatus,
        p_token_hash: hashPlanMemberToken(rawToken),
      });
      if (error) throw new Error(error.message);
      if (data === "forbidden" || data === "not_found" || data === "closed" || data === "invalid") return { ok: false, error: data };
      if (data !== "ok") return { ok: false, error: "error" };
      const plan = await this.get(id);
      return plan ? { ok: true, plan } : { ok: false, error: "error" };
    } catch (error) {
      console.error("[plans] presence failed:", error instanceof Error ? error.message : error);
      return { ok: false, error: "error" };
    }
  },
  async updateUsualDrink(id, rawToken, rawDrink) {
    const drink = cleanPlanUsualDrink(rawDrink);
    if (!isPlanId(id) || typeof rawToken !== "string" || !drink) {
      return { ok: false, error: "invalid" };
    }
    const lookup = await planStateResult(id);
    if (!lookup.ok) return { ok: false, error: "error" };
    if (!lookup.plan) return { ok: false, error: "not_found" };
    try {
      // The seat is found by its own token hash, so a member sets their own
      // drink and nobody else's. `updated_at` is left alone: it dates presence.
      const { data, error } = await requireSupabaseAdmin().from(MEMBERS)
        .update({ usual_drink: drink })
        .eq("plan_id", id).eq("token_hash", hashPlanMemberToken(rawToken))
        .is("membership_revoked_at", null)
        .select("id").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return { ok: false, error: "forbidden" };
      const plan = await this.get(id);
      return plan ? { ok: true, plan } : { ok: false, error: "error" };
    } catch (error) {
      console.error("[plans] usual drink failed:", error instanceof Error ? error.message : error);
      return { ok: false, error: "error" };
    }
  },
  async update(id, rawToken, update) {
    if (!isPlanId(id) || typeof rawToken !== "string") return { ok: false, error: "invalid" };
    const admin = requireSupabaseAdmin();
    if (update.editDetails) {
      const identity = await planMemberIdentityResult(id, rawToken);
      if (!identity.ok) return { ok: false, error: "error" };
      if (identity.identity?.role !== "host") return { ok: false, error: "forbidden" };
    }
    const saveEditColumns = async () => {
      if (!update.editDetails) return;
      const { data, error } = await admin.from(PLANS)
        .update({ title: update.editDetails.title, start_time: update.editDetails.startTime })
        .eq("id", id).select("id").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Plan was not found while saving crawl details.");
    };
    let persistedContext: Json | NightContext | null = update.context ?? null;
    if (update.editDetails) {
      const current = await this.get(id);
      persistedContext = contextWithPlanDetails(update.context ?? current?.context ?? null, update.editDetails);
    }
    if (update.stops) {
      const stops = cleanReplacementStops(update.stops);
      const expectedRouteRevision = update.expectedRouteRevision;
      if (!stops || typeof expectedRouteRevision !== "number" || !Number.isInteger(expectedRouteRevision) || expectedRouteRevision < 1 || update.status) return { ok: false, error: "invalid" };
      try {
        const { data, error } = await admin.rpc("replace_plan_route_atomic", {
          p_plan_id: id,
          p_token_hash: hashPlanMemberToken(rawToken),
          p_expected_route_revision: expectedRouteRevision,
          p_stops: stops.map(({ venueId, venueName, selectedDrinkPriceEvidence }) => ({
            venueId, venueName,
            ...(selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence } : {}),
          })),
          p_context: persistedContext,
          // Anchored Plans upgrade to a grounded route only after proof verification.
          p_grounded_upgrade: update.groundedUpgrade === true,
        });
        if (error) throw new Error(error.message);
        if (data !== "ok") return { ok: false, error: data === "not_found" ? "not_found" : data === "forbidden" ? "forbidden" : data === "conflict" ? "conflict" : "invalid" };
        await saveEditColumns();
        const plan = await this.get(id);
        return plan ? { ok: true, plan } : { ok: false, error: "error" };
      } catch (error) {
        console.error("[plans] route replacement failed:", error instanceof Error ? error.message : error);
        return { ok: false, error: "error" };
      }
    }
    try {
      const { data, error } = await admin.rpc("update_legacy_plan_status_context_atomic", {
        p_plan_id: id,
        p_token_hash: hashPlanMemberToken(rawToken),
        p_status: update.status ?? null,
        p_context: persistedContext,
      });
      if (error) throw new Error(error.message);
      if (data !== "ok") {
        return { ok: false, error: data === "not_found" ? "not_found" : data === "forbidden" ? "forbidden" : data === "invalid" ? "invalid" : "error" };
      }
      await saveEditColumns();
      const plan = await this.get(id);
      return plan ? { ok: true, plan } : { ok: false, error: "error" };
    } catch (error) {
      console.error("[plans] metadata update failed:", error instanceof Error ? error.message : error);
      return { ok: false, error: "error" };
    }
  },
  async addAction(id, rawToken, action) {
    if (!isPlanId(id) || typeof rawToken !== "string" || !isPlanIdempotencyKey(action.idempotencyKey)) return { ok: false, error: "invalid" };
    // Completion is intentionally not an ordinary action write: it must insert
    // the ending action, completion record, and terminal status atomically.
    if (action.type === "ending") return { ok: false, error: "invalid" };
    const currentResult = await planStateResult(id);
    if (!currentResult.ok) return { ok: false, error: "error" };
    if (!currentResult.plan) return { ok: false, error: "not_found" };
    const identityResult = await planMemberIdentityResult(id, rawToken);
    if (!identityResult.ok) return { ok: false, error: "error" };
    const identity = identityResult.identity;
    if (!identity?.collaborationAuthorized || (action.type === "swapped" && identity.role !== "host")) return { ok: false, error: "forbidden" };
    if (!Number.isInteger(action.stopPosition)) {
      return { ok: false, error: "invalid" };
    }
    const key = action.idempotencyKey.trim();
    const requestHash = planRequestDigest({ type: action.type, stopPosition: action.stopPosition ?? null,
      ...(action.expectedRouteRevision !== undefined || action.venueId !== undefined
        ? { expectedRouteRevision: action.expectedRouteRevision, venueId: action.venueId } : {}),
    });
    const createdAt = new Date().toISOString();
    const { data, error } = await requireSupabaseAdmin().rpc("add_plan_action_idempotent_atomic", {
      p_plan_id: id,
      p_token_hash: hashPlanMemberToken(rawToken),
      p_action_id: planIdempotentUuid(`plan-action:${id}:${identity.memberId}`, key),
      p_type: action.type,
      p_stop_position: action.stopPosition ?? null,
      p_idempotency_key_hash: planIdempotencyDigest(`plan-action-key:${id}`, key),
      p_request_hash: requestHash,
      p_created_at: createdAt,
      p_expected_route_revision: action.expectedRouteRevision ?? null,
      p_venue_id: action.venueId ?? null,
    });
    if (error) return { ok: false, error: "error" };
    if (data === "forbidden") return { ok: false, error: "forbidden" };
    if (data === "not_found") return { ok: false, error: "not_found" };
    if (data === "conflict") return { ok: false, error: "conflict" };
    if (data === "closed") return { ok: false, error: "closed" };
    if (data === "invalid") return { ok: false, error: "invalid" };
    if (data !== "applied" && data !== "replayed") return { ok: false, error: "error" };
    const plan = await this.get(id);
    return plan ? { ok: true, plan } : { ok: false, error: "error" };
  },
  async getCompletion(id) {
    if (!isPlanId(id)) return null;
    try {
      const { data, error } = await requireSupabaseAdmin().from(COMPLETIONS)
        .select(PLAN_COMPLETION_SELECT)
        .eq("plan_id", id).maybeSingle();
      return error || !data ? null : await revalidateCompletion(completionFromRow(data as Record<string, unknown>));
    } catch {
      return null;
    }
  },
  async complete(id, rawToken, input) {
    if (!isPlanId(id) || typeof rawToken !== "string" || !Number.isInteger(input.expectedRouteRevision) ||
        input.expectedRouteRevision < 1 || !cleanEndingSelection(input.endingSelection, input.ending)) {
      return { ok: false, error: "invalid" };
    }
    const legacyLookup = await planStateResult(id);
    if (!legacyLookup.ok) return { ok: false, error: "error" };
    if (!legacyLookup.plan) return { ok: false, error: "not_found" };
    const identityResult = await planMemberIdentityResult(id, rawToken);
    if (!identityResult.ok) return { ok: false, error: "error" };
    if (identityResult.identity?.role !== "host") return { ok: false, error: "forbidden" };
    try {
      const { data, error } = await requireSupabaseAdmin().rpc("complete_plan_atomic", {
        p_plan_id: id,
        p_token_hash: hashPlanMemberToken(rawToken),
        p_expected_route_revision: input.expectedRouteRevision,
        p_completion_id: randomUUID(),
        p_action_id: randomUUID(),
        p_ending: input.ending,
        p_terminal_venue_id: input.terminalVenueId ?? null,
        p_ending_selection: input.endingSelection,
        p_completed_at: new Date().toISOString(),
      });
      if (error) throw new Error(error.message);
      if (data !== "completed" && data !== "already_completed") return { ok: false, error: data === "forbidden" ? "forbidden" : data === "conflict" ? "conflict" : data === "closed" ? "closed" : data === "not_found" ? "not_found" : data === "arrival_required" ? "arrival_required" : "invalid" };
      const [plan, completion] = await Promise.all([this.get(id), this.getCompletion(id)]);
      return plan && completion ? { ok: true, plan, completion, created: data === "completed" } : { ok: false, error: "error" };
    } catch (error) {
      console.error("[plans] completion failed:", error instanceof Error ? error.message : error);
      return { ok: false, error: "error" };
    }
  },
};

function publicCompletion(completion: StoredCompletion): PlanCompletionDTO {
  return {
    id: completion.id,
    planId: completion.planId,
    ending: completion.ending,
    terminalVenueId: completion.terminalVenueId,
    endingSelection: completion.endingSelection ? structuredClone(completion.endingSelection) : null,
    finalPintDropId: completion.finalPintDropId,
    routeRevision: completion.routeRevision,
    routeSnapshot: completion.routeSnapshot.map((stop) => ({ ...stop })),
    qualifyingArrival: completion.qualifyingArrival ? { ...completion.qualifyingArrival } : null,
    completedAt: completion.completedAt,
  };
}
/** Mirrors the DB column default (encode(gen_random_bytes(16), 'hex')) for the memory store. */
function mintInviteToken(): string {
  return randomBytes(16).toString("hex");
}

function publicState(value: MemoryPlan): PlanState {
  return {
    plan: { ...value.plan },
    stops: value.stops.map((stop) => ({ ...stop })).sort((a, b) => a.position - b.position),
    crew: value.crew.map((member) => ({
      id: member.id,
      name: member.name,
      status: member.status,
      joinedAt: member.joinedAt,
      updatedAt: member.updatedAt,
      ...(member.usualDrink ? { usualDrink: member.usualDrink } : {}),
    }))
      .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)),
    context: value.context ? structuredClone(value.context) : null,
    actions: value.actions.map((action) => ({ ...action })),
    ending: value.ending,
  };
}

async function publicValidatedState(value: MemoryPlan): Promise<PlanState> {
  const state = publicState(value);
  return { ...state, stops: await revalidatePlanStops(state.stops) };
}

function stamp(): string {
  planMemory.sequence += 1;
  return new Date(Date.now() + planMemory.sequence).toISOString();
}

export const memoryPlanStore: PlanStore = {
  async create(input, options = {}) {
    const clean = cleanCreatePlan(input);
    if (!clean) return { ok: false, error: "invalid" };
    const anchor = validatedCreateAnchor(clean, options.anchor);
    if (anchor === "invalid") return { ok: false, error: "invalid" };
    const key = isPlanIdempotencyKey(options.idempotencyKey) ? options.idempotencyKey.trim() : randomUUID();
    const keyHash = planIdempotencyDigest("plan-create-key", key);
    const requestHash = createRequestHash(clean, options);
    const replay = planMemory.createRequests.get(keyHash);
    if (replay) {
      if (replay.requestHash !== requestHash) return { ok: false, error: "conflict" };
      const existing = memoryPlans.get(replay.planId);
      return existing
        ? { ok: true, plan: await publicValidatedState(existing), memberToken: planIdempotencyDigest("plan-create-token", key), role: "host", created: false }
        : { ok: false, error: "error" };
    }
    const id = planIdempotentUuid("plan-create-id", key);
    const memberToken = planIdempotencyDigest("plan-create-token", key);
    const createdAt = stamp();
    const plan: MemoryPlan = {
      plan: {
        id, title: clean.title, startTime: clean.startTime, createdAt, routeRevision: 1, status: "draft",
        anchorVenueId: anchor?.venueId ?? null,
        anchorSource: anchor?.source ?? null,
        outcome: anchor?.outcome ?? null,
        // A grounded route is route-ready at creation; an anchor-only draft
        // stays not-ready until it is upgraded.
        routeReadyAt: anchor?.outcome === "route" ? createdAt : null,
      },
      stops: options.shortlist ? [] : clean.stops.map((stop, position) => ({ ...stop, position })),
      crew: [{
        id: planIdempotentUuid("plan-create-member", key), name: clean.creatorName, status: "in", joinedAt: createdAt,
        updatedAt: createdAt, tokenHash: hashPlanMemberToken(memberToken), collaborationAuthorized: true,
      }],
      context: clean.context ? structuredClone(clean.context) : null,
      actions: [],
      ending: null,
      completion: null,
      inviteToken: mintInviteToken(),
      ...(options.shortlist ? { shortlist: {
        options: structuredClone(options.shortlist.options),
        organiserId: planIdempotentUuid("plan-create-member", key),
        votes: {},
        confirmed: null,
        expiresAt: new Date(Date.parse(createdAt) + PLAN_SHORTLIST_TTL_MS).toISOString(),
      } } : {}),
    };
    memoryPlans.set(id, plan);
    planMemory.inviteTokens.set(plan.inviteToken, id);
    planMemory.createRequests.set(keyHash, { requestHash, planId: id });
    return { ok: true, plan: await publicValidatedState(plan), memberToken, role: "host", created: true };
  },
  // The memory store cannot fail to be reached, so it never answers
  // "unavailable": an absence here really is an absence.
  async read(id) {
    if (!isPlanId(id)) return { status: "absent" };
    const plan = memoryPlans.get(id);
    return plan ? { status: "found", state: await publicValidatedState(plan) } : { status: "absent" };
  },
  async get(id) {
    const result = await this.read(id);
    return result.status === "found" ? result.state : null;
  },
  async join(id, rawName, options = {}) {
    const name = cleanCrewName(rawName);
    if (!isPlanId(id) || !name) return { ok: false, error: "invalid" };
    const plan = memoryPlans.get(id);
    if (!plan) return { ok: false, error: "not_found" };
    const key = isPlanIdempotencyKey(options.idempotencyKey) ? options.idempotencyKey.trim() : randomUUID();
    const userId = typeof options.userId === "string" ? options.userId.trim() : "";
    const keyHash = planIdempotencyDigest(`plan-join-key:${id}`, key);
    const requestHash = planRequestDigest({
      name,
      collaborationAuthorized: options.collaborationAuthorized === true,
      ...(userId ? { userId } : {}),
    });
    const replay = planMemory.joinRequests.get(`${id}:${keyHash}`);
    if (replay) {
      if (replay.requestHash !== requestHash && userId) {
        const accountReplay = await reconcileMemoryPlanAccountJoin(
          id,
          key,
          name,
          options.collaborationAuthorized === true,
          userId,
        );
        if (accountReplay) return accountReplay;
      }
      if (replay.requestHash !== requestHash) return { ok: false, error: "conflict" };
      const member = plan.crew.find((candidate) => candidate.id === replay.memberId);
      if (!member) return { ok: false, error: "error" };
      const memberToken = userId ? planAccountMemberToken(id, userId) : planIdempotencyDigest(`plan-join-token:${id}`, key);
      if (member.tokenHash !== hashPlanMemberToken(memberToken)) return { ok: false, error: "conflict" };
      return {
        ok: true, plan: await publicValidatedState(plan), memberToken,
        role: "guest", collaborationAuthorized: options.collaborationAuthorized === true,
      };
    }
    const accountMember = userId ? plan.crew.find((member) => member.userId === userId) : undefined;
    if (accountMember) {
      if (plan.crew[0]?.id === accountMember.id) return { ok: false, error: "account_conflict" };
      const memberToken = planAccountMemberToken(id, userId);
      accountMember.tokenHash = hashPlanMemberToken(memberToken);
      accountMember.collaborationAuthorized ||= options.collaborationAuthorized === true;
      planMemory.joinRequests.set(`${id}:${keyHash}`, { requestHash, memberId: accountMember.id, origin: "plan" });
      return { ok: true, plan: await publicValidatedState(plan), memberToken, role: "guest", collaborationAuthorized: accountMember.collaborationAuthorized };
    }
    if (plan.crew.length >= CREW_MAX_MEMBERS) return { ok: false, error: "full" };
    const memberToken = userId ? planAccountMemberToken(id, userId) : planIdempotencyDigest(`plan-join-token:${id}`, key);
    const at = stamp();
    const collaborationAuthorized = options.collaborationAuthorized === true;
    const memberId = planIdempotentUuid(`plan-join-member:${id}`, key);
    plan.crew.push({ id: memberId, name, status: "in", joinedAt: at, updatedAt: at, tokenHash: hashPlanMemberToken(memberToken), collaborationAuthorized, ...(userId ? { userId } : {}) });
    planMemory.joinRequests.set(`${id}:${keyHash}`, {
      requestHash,
      memberId,
      origin: "plan",
    });
    return { ok: true, plan: await publicValidatedState(plan), memberToken, role: "guest", collaborationAuthorized };
  },
  async updatePresence(id, rawToken, rawStatus) {
    if (!isPlanId(id) || typeof rawToken !== "string" || !isCrewPresenceStatus(rawStatus)) {
      return { ok: false, error: "invalid" };
    }
    const plan = memoryPlans.get(id);
    if (!plan) return { ok: false, error: "not_found" };
    const member = plan.crew.find((candidate) => candidate.tokenHash === hashPlanMemberToken(rawToken));
    if (!member) return { ok: false, error: "forbidden" };
    if (plan.plan.status === "completed" || plan.plan.status === "abandoned") return { ok: false, error: "closed" };
    member.status = rawStatus;
    member.updatedAt = stamp();
    return { ok: true, plan: await publicValidatedState(plan) };
  },
  async updateUsualDrink(id, rawToken, rawDrink) {
    const drink = cleanPlanUsualDrink(rawDrink);
    if (!isPlanId(id) || typeof rawToken !== "string" || !drink) {
      return { ok: false, error: "invalid" };
    }
    const plan = memoryPlans.get(id);
    if (!plan) return { ok: false, error: "not_found" };
    const member = plan.crew.find((candidate) => candidate.tokenHash === hashPlanMemberToken(rawToken));
    if (!member) return { ok: false, error: "forbidden" };
    member.usualDrink = drink;
    return { ok: true, plan: await publicValidatedState(plan) };
  },
  async update(id, rawToken, update) {
    if (!isPlanId(id) || typeof rawToken !== "string") return { ok: false, error: "invalid" };
    const plan = memoryPlans.get(id);
    if (!plan) return { ok: false, error: "not_found" };
    if (plan.crew[0]?.tokenHash !== hashPlanMemberToken(rawToken)) return { ok: false, error: "forbidden" };
    if (update.stops) {
      const stops = cleanReplacementStops(update.stops);
      if (!stops || !Number.isInteger(update.expectedRouteRevision) || update.expectedRouteRevision! < 1 || update.status) return { ok: false, error: "invalid" };
      if (routeRevisionOf(plan.plan) !== update.expectedRouteRevision) return { ok: false, error: "conflict" };
      if (plan.plan.status === "completed" || plan.plan.status === "abandoned") return { ok: false, error: "invalid" };
      // An anchored Plan keeps its accepted Venue as Stop 1 — the anchor never
      // moves or gains an ordinary Swap. Replacing a one-Stop anchor-only draft
      // with three Stops is the atomic upgrade to a grounded route, and it is
      // only allowed once the caller has verified the grounding proof.
      if (plan.plan.anchorVenueId && (!update.groundedUpgrade || stops[0]?.venueId !== plan.plan.anchorVenueId)) {
        return { ok: false, error: "forbidden" };
      }
      if (!proposalPreservesNight(publicState(plan), stops)) return { ok: false, error: "forbidden" };
      // One synchronous mutation keeps the demo store's route + revision
      // semantics equivalent to the production RPC transaction.
      const context = update.context ?? plan.context;
      plan.stops = stops.map((stop) => {
        if (!stop.selectedDrinkPriceEvidence ||
          (!context?.zeroProof && stop.selectedDrinkPriceEvidence.category === context?.drinkCategory)) return stop;
        const nextStop = { ...stop };
        delete nextStop.selectedDrinkPriceEvidence;
        return nextStop;
      });
      plan.plan.routeRevision = routeRevisionOf(plan.plan) + 1;
      if (plan.plan.anchorVenueId) {
        plan.plan.outcome = "route";
        // routeReadyAt is stamped once and then immutable across later edits.
        plan.plan.routeReadyAt ??= stamp();
      }
      if (update.context) plan.context = structuredClone(update.context);
      if (update.editDetails) {
        plan.plan.title = update.editDetails.title;
        plan.plan.startTime = update.editDetails.startTime;
        if (update.editDetails.note !== undefined) plan.plan.note = update.editDetails.note;
        if (update.editDetails.drinkCategory !== undefined) plan.plan.drinkCategory = update.editDetails.drinkCategory;
      }
      return { ok: true, plan: await publicValidatedState(plan) };
    }
    if (update.status && !canTransitionPlannedNight(plan.plan.status ?? "draft", update.status)) return { ok: false, error: "invalid" };
    if (update.status) plan.plan.status = update.status;
    if (update.status === "ending" || update.status === "completed" || update.status === "abandoned") clearMemoryPlanLiveLocation(id);
    if (update.context) {
      plan.context = structuredClone(update.context);
      for (const stop of plan.stops) {
        if (stop.selectedDrinkPriceEvidence && (update.context.zeroProof
          || stop.selectedDrinkPriceEvidence.category !== update.context.drinkCategory)) {
          delete stop.selectedDrinkPriceEvidence;
        }
      }
    }
    if (update.editDetails) {
      plan.plan.title = update.editDetails.title;
      plan.plan.startTime = update.editDetails.startTime;
      if (update.editDetails.note !== undefined) plan.plan.note = update.editDetails.note;
      if (update.editDetails.drinkCategory !== undefined) plan.plan.drinkCategory = update.editDetails.drinkCategory;
    }
    return { ok: true, plan: await publicValidatedState(plan) };
  },
  async addAction(id, rawToken, action) {
    if (!isPlanId(id) || typeof rawToken !== "string" || !isPlanIdempotencyKey(action.idempotencyKey)) return { ok: false, error: "invalid" };
    if (action.type === "ending") return { ok: false, error: "invalid" };
    const plan = memoryPlans.get(id);
    if (!plan) return { ok: false, error: "not_found" };
    const actorIndex = plan.crew.findIndex((candidate) => candidate.tokenHash === hashPlanMemberToken(rawToken));
    if (actorIndex < 0 || !plan.crew[actorIndex]?.collaborationAuthorized || (action.type === "swapped" && actorIndex !== 0)) return { ok: false, error: "forbidden" };
    if (!Number.isInteger(action.stopPosition)) {
      return { ok: false, error: "invalid" };
    }
    const key = action.idempotencyKey.trim();
    const keyHash = planIdempotencyDigest(`plan-action-key:${id}`, key);
    const requestHash = planRequestDigest({ type: action.type, stopPosition: action.stopPosition ?? null,
      ...(action.expectedRouteRevision !== undefined || action.venueId !== undefined
        ? { expectedRouteRevision: action.expectedRouteRevision, venueId: action.venueId } : {}),
    });
    const requestId = `${id}:${plan.crew[actorIndex]!.id}:${keyHash}`;
    const replay = planMemory.actionRequests.get(requestId);
    if (replay) {
      return replay.requestHash === requestHash ? { ok: true, plan: await publicValidatedState(plan) } : { ok: false, error: "conflict" };
    }
    if (plan.plan.status === "completed" || plan.plan.status === "abandoned") return { ok: false, error: "closed" };
    const bound = action.expectedRouteRevision !== undefined || action.venueId !== undefined;
    if (bound && (!Number.isInteger(action.expectedRouteRevision) || action.expectedRouteRevision! < 1
      || typeof action.venueId !== "string" || !action.venueId.trim())) return { ok: false, error: "invalid" };
    if (bound && (action.expectedRouteRevision !== routeRevisionOf(plan.plan)
      || !plan.stops.some((stop) => stop.position === action.stopPosition && stop.venueId === action.venueId))) {
      return { ok: false, error: "conflict" };
    }
    if (!plan.stops.some((stop) => stop.position === action.stopPosition)) {
      return { ok: false, error: "invalid" };
    }
    const actionId = planIdempotentUuid(`plan-action:${id}:${plan.crew[actorIndex]!.id}`, key);
    plan.actions.push({ id: actionId, type: action.type, stopPosition: action.stopPosition ?? null, ending: action.ending ?? null, createdAt: stamp(), ...(bound ? { routeRevision: action.expectedRouteRevision, venueId: action.venueId } : {}) });
    planMemory.actionRequests.set(requestId, { requestHash, actionId });
    if (plan.plan.status === "draft" || plan.plan.status === "ready") plan.plan.status = "active";
    return { ok: true, plan: await publicValidatedState(plan) };
  },
  async getCompletion(id) {
    if (!isPlanId(id)) return null;
    const completion = memoryPlans.get(id)?.completion;
    if (!completion) return null;
    return revalidateCompletion(publicCompletion(completion));
  },
  async complete(id, rawToken, input) {
    if (!isPlanId(id) || typeof rawToken !== "string" || !Number.isInteger(input.expectedRouteRevision) ||
        input.expectedRouteRevision < 1 || !cleanEndingSelection(input.endingSelection, input.ending)) {
      return { ok: false, error: "invalid" };
    }
    const plan = memoryPlans.get(id);
    if (!plan) return { ok: false, error: "not_found" };
    const actor = plan.crew.find((candidate) => candidate.tokenHash === hashPlanMemberToken(rawToken));
    if (!actor) return { ok: false, error: "forbidden" };
    if (plan.crew[0]?.id !== actor.id) return { ok: false, error: "forbidden" };
    if (routeRevisionOf(plan.plan) !== input.expectedRouteRevision) return { ok: false, error: "conflict" };
    if (plan.completion) {
      return { ok: true, plan: await publicValidatedState(plan), completion: await revalidateCompletion(publicCompletion(plan.completion)), created: false };
    }
    if (plan.plan.status === "abandoned") return { ok: false, error: "closed" };
    const qualifyingArrival = plan.actions.find((action) => (
      action.type === "arrived"
      && action.stopPosition !== null
      && plan.stops.some((stop) => stop.position === action.stopPosition)
    ));
    if (!qualifyingArrival || qualifyingArrival.stopPosition === null) return { ok: false, error: "arrival_required" };
    if (!canTransitionPlannedNight(plan.plan.status ?? "draft", "completed")) return { ok: false, error: "closed" };
    if (input.ending === "food" && !input.terminalVenueId) return { ok: false, error: "invalid" };
    if (input.terminalVenueId && !plan.stops.some((stop) => stop.venueId === input.terminalVenueId)) return { ok: false, error: "invalid" };
    const completedAt = stamp();
    const completion: StoredCompletion = {
      id: randomUUID(),
      planId: id,
      ending: input.ending,
      terminalVenueId: input.terminalVenueId ?? null,
      endingSelection: structuredClone(input.endingSelection),
      finalPintDropId: null,
      routeRevision: routeRevisionOf(plan.plan),
      routeSnapshot: plan.stops.map((stop) => ({ ...stop })),
      qualifyingArrival: {
        actionId: qualifyingArrival.id,
        stopPosition: qualifyingArrival.stopPosition,
        arrivedAt: qualifyingArrival.createdAt,
      },
      actorMemberId: actor.id,
      completedAt,
    };
    // No await follows validation: ending action, terminal plan state, and
    // completion record become visible together or not at all.
    plan.actions.push({ id: randomUUID(), type: "ending", stopPosition: null, ending: input.ending, createdAt: completedAt });
    plan.plan.status = "completed";
    clearMemoryPlanLiveLocation(id);
    plan.ending = input.ending;
    plan.completion = completion;
    return { ok: true, plan: await publicValidatedState(plan), completion: await revalidateCompletion(publicCompletion(completion)), created: true };
  },
};

export type PlanMemberIdentity = { memberId: string; role: PlanMemberRole; collaborationAuthorized: boolean };
/** Server-only: a seat and the account that claimed it. The account never leaves the server. */
export type PlanMemberSeat = { identity: PlanMemberIdentity; userId: string | null };
export type PlanMemberIdentityResult = { ok: true; identity: PlanMemberIdentity | null } | { ok: false; error: "error" };
export type LegacyPlanMemberIdentityResult = PlanMemberIdentityResult | { ok: false; error: "not_found" };
export type PlanCompletionLookupResult = { ok: true; completion: PlanCompletionDTO | null } | { ok: false; error: "error" };
export type PlanStateLookupResult = { ok: true; plan: PlanState | null } | { ok: false; error: "error" };

async function supabaseLegacyPlanExists(id: string): Promise<{ ok: true; exists: boolean } | { ok: false; error: "error" }> {
  try {
    const { data, error } = await requireSupabaseAdmin().from(PLANS).select("id")
      .eq("id", id)
      .is("social_owner_account_id", null)
      .maybeSingle();
    return error ? { ok: false, error: "error" } : { ok: true, exists: Boolean(data) };
  } catch {
    return { ok: false, error: "error" };
  }
}

async function supabaseLegacyPlanMemberSeat(id: string, rawToken: string): Promise<{ ok: true; seat: PlanMemberSeat | null } | { ok: false; error: "error" | "not_found" }> {
  try {
    const boundary = await supabaseLegacyPlanExists(id);
    if (!boundary.ok) return boundary;
    if (!boundary.exists) return { ok: false, error: "not_found" };
    const { data, error } = await requireSupabaseAdmin().from(MEMBERS)
      .select("id,token_hash,joined_at,can_collaborate,user_id")
      .eq("plan_id", id)
      .is("membership_revoked_at", null)
      .order("joined_at").order("id");
    if (error) return { ok: false, error: "error" };
    const rows = data ?? [];
    const index = rows.findIndex((member) => member.token_hash === hashPlanMemberToken(rawToken.trim()));
    const member = rows[index];
    return {
      ok: true,
      seat: !member ? null : {
        identity: {
          memberId: String(member.id),
          role: index === 0 ? "host" : "guest",
          collaborationAuthorized: index === 0 || member.can_collaborate === true,
        },
        userId: typeof member.user_id === "string" && member.user_id.trim() ? member.user_id.trim() : null,
      },
    };
  } catch {
    return { ok: false, error: "error" };
  }
}

async function supabaseLegacyPlanMemberIdentityResult(id: string, rawToken: string): Promise<LegacyPlanMemberIdentityResult> {
  const result = await supabaseLegacyPlanMemberSeat(id, rawToken);
  return result.ok ? { ok: true, identity: result.seat?.identity ?? null } : result;
}

async function supabasePlanMemberIdentityResult(id: string, rawToken: string): Promise<PlanMemberIdentityResult> {
  const result = await supabaseLegacyPlanMemberIdentityResult(id, rawToken);
  return !result.ok && result.error === "not_found"
    ? { ok: true, identity: null }
    : result;
}

/**
 * One guest capability (launch review 3.5): a guest who holds the host's
 * classic invite link may vote, propose, add a need and check in. This lifts
 * an EXISTING non-host seat to that capability. It never creates a seat, never
 * touches the host row and never revives a revoked one, and it only ever
 * grants, so a repeat is harmless. False means no live seat matched or the
 * write did not run.
 */
export async function grantPlanMemberCollaboration(id: string, rawToken: unknown): Promise<boolean> {
  if (!isPlanId(id) || typeof rawToken !== "string" || !rawToken.trim()) return false;
  const identity = await planMemberIdentity(id, rawToken);
  if (!identity) return false;
  if (identity.role === "host" || identity.collaborationAuthorized) return true;
  if (!isSupabaseConfigured()) return grantMemoryPlanCollaboration(id, rawToken.trim());
  try {
    const { data, error } = await requireSupabaseAdmin().from(MEMBERS)
      .update({ can_collaborate: true })
      .eq("plan_id", id)
      .eq("id", identity.memberId)
      .is("membership_revoked_at", null)
      .select("id");
    return !error && Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

export function grantMemoryPlanCollaboration(id: string, rawToken: unknown): boolean {
  if (isSupabaseConfigured() || !isPlanId(id) || typeof rawToken !== "string") return false;
  const member = memoryPlans.get(id)?.crew.find((candidate) => candidate.tokenHash === hashPlanMemberToken(rawToken));
  if (!member) return false;
  member.collaborationAuthorized = true;
  return true;
}

/**
 * Keyless-store seam for public Going RSVPs. The ordinary Plan join remains
 * the one membership writer, while this wrapper returns its deterministic
 * member id so the RSVP row can retain the canonical link.
 */
export async function joinMemoryPlanInviteRsvpMember(
  id: string,
  name: string,
  idempotencyKey: string,
  userId?: string,
): Promise<MemoryPlanInviteMembershipResult> {
  if (isSupabaseConfigured()) return { ok: false, error: "error" };
  const memberName = cleanCrewName(name);
  if (!memberName) return { ok: false, error: "invalid" };
  const keyHash = planIdempotencyDigest(`plan-join-key:${id}`, idempotencyKey);
  const replayKey = `${id}:${keyHash}`;
  const existingReplay = planMemory.joinRequests.get(replayKey);
  if (existingReplay && existingReplay.origin !== "invite_rsvp") {
    return { ok: false, error: "conflict" };
  }
  // A Going RSVP through the host's invite link is the same capability as a
  // join through it, so the seat may collaborate (launch review 3.5).
  const joined = await memoryPlanStore.join(id, memberName, {
    collaborationAuthorized: true,
    idempotencyKey,
    userId,
  });
  if (!joined.ok) {
    if (joined.error !== "conflict") return joined;
    const replay = planMemory.joinRequests.get(replayKey);
    const member = memoryPlans.get(id)?.crew.find((candidate) => candidate.id === replay?.memberId);
    if (
      !replay
      || replay.origin !== "invite_rsvp"
      || !member
    ) return joined;
    member.name = memberName;
    member.updatedAt = stamp();
    member.collaborationAuthorized = true;
    replay.requestHash = planRequestDigest({ name: memberName, collaborationAuthorized: true, ...(userId ? { userId } : {}) });
    const plan = await memoryPlanStore.get(id);
    return plan
      ? {
          ok: true,
          plan,
          memberToken: userId ? planAccountMemberToken(id, userId) : planIdempotencyDigest(`plan-join-token:${id}`, idempotencyKey),
          role: "guest",
          collaborationAuthorized: true,
          memberId: member.id,
        }
      : { ok: false, error: "error" };
  }
  const member = memoryPlans.get(id)?.crew.find((candidate) => candidate.tokenHash === hashPlanMemberToken(joined.memberToken));
  const replay = planMemory.joinRequests.get(replayKey);
  if (!member || !replay || replay.memberId !== member.id) {
    return { ok: false, error: "error" };
  }
  if (!existingReplay) replay.origin = "invite_rsvp";
  if (member.name !== memberName) {
    member.name = memberName;
    member.updatedAt = stamp();
  }
  return { ...joined, memberId: member.id };
}

/**
 * Remove only a non-host member linked from an invite RSVP. Matching join
 * replay state leaves with the member so the same device can join again.
 */
export function removeMemoryPlanInviteRsvpMember(id: string, memberId: string): boolean {
  if (isSupabaseConfigured()) return false;
  const plan = memoryPlans.get(id);
  if (!plan) return true;
  const memberIndex = plan.crew.findIndex((member) => member.id === memberId);
  if (memberIndex === 0) return false;
  memoryPlanLiveLocations.get(id)?.delete(memberId);
  if (memberIndex > 0) plan.crew.splice(memberIndex, 1);
  for (const [requestKey, request] of planMemory.joinRequests) {
    if (requestKey.startsWith(`${id}:`) && request.memberId === memberId) {
      planMemory.joinRequests.delete(requestKey);
    }
  }
  return true;
}

/** Resolves a private member capability to its canonical role without exposing the stored hash. */
export async function planMemberIdentity(id: string, rawToken: unknown): Promise<PlanMemberIdentity | null> {
  if (!isPlanId(id) || typeof rawToken !== "string" || !rawToken.trim()) return null;
  if (isSupabaseConfigured()) {
    const result = await supabasePlanMemberIdentityResult(id, rawToken);
    return result.ok ? result.identity : null;
  }
  const hash = hashPlanMemberToken(rawToken.trim());
  const plan = memoryPlans.get(id);
  if (!plan) return null;
  const index = plan.crew.findIndex((member) => member.tokenHash === hash);
  const member = plan.crew[index];
  return !member ? null : { memberId: member.id, role: index === 0 ? "host" : "guest", collaborationAuthorized: index === 0 || member.collaborationAuthorized };
}

export async function planMemberIdentityResult(id: string, rawToken: unknown): Promise<PlanMemberIdentityResult> {
  if (!isPlanId(id) || typeof rawToken !== "string" || !rawToken.trim()) return { ok: true, identity: null };
  if (!isSupabaseConfigured()) return { ok: true, identity: await planMemberIdentity(id, rawToken) };
  return supabasePlanMemberIdentityResult(id, rawToken);
}

/** The live seat a capability names, with the account that claimed it, in one read. */
export async function planMemberSeatResult(id: string, rawToken: unknown): Promise<{ ok: true; seat: PlanMemberSeat | null } | { ok: false }> {
  if (!isPlanId(id) || typeof rawToken !== "string" || !rawToken.trim()) return { ok: true, seat: null };
  if (isSupabaseConfigured()) {
    const result = await supabaseLegacyPlanMemberSeat(id, rawToken);
    return result.ok || result.error === "not_found" ? { ok: true, seat: result.ok ? result.seat : null } : { ok: false };
  }
  const identity = await planMemberIdentity(id, rawToken);
  const userId = identity ? memoryPlans.get(id)?.crew.find((member) => member.id === identity.memberId)?.userId : null;
  return { ok: true, seat: identity ? { identity, userId: userId || null } : null };
}

/** Resolves legacy member authority while preserving a missing or Crew-bound Plan as not found. */
export async function legacyPlanMemberIdentityResult(id: string, rawToken: unknown): Promise<LegacyPlanMemberIdentityResult> {
  if (!isPlanId(id)) return { ok: false, error: "not_found" };
  if (typeof rawToken !== "string" || !rawToken.trim()) return { ok: true, identity: null };
  if (isSupabaseConfigured()) return supabaseLegacyPlanMemberIdentityResult(id, rawToken);
  if (!memoryPlans.has(id)) return { ok: false, error: "not_found" };
  return { ok: true, identity: await planMemberIdentity(id, rawToken) };
}

/** Distinguishes a genuinely missing public Plan from a configured-store outage. */
export async function planStateResult(id: string): Promise<PlanStateLookupResult> {
  if (!isPlanId(id)) return { ok: true, plan: null };
  if (!isSupabaseConfigured()) return { ok: true, plan: await memoryPlanStore.get(id) };
  try {
    const { data, error } = await requireSupabaseAdmin().from(PLANS).select("id")
      .eq("id", id)
      .is("social_owner_account_id", null)
      .maybeSingle();
    if (error) return { ok: false, error: "error" };
    if (!data) return { ok: true, plan: null };
    const plan = await supabasePlanStore.get(id);
    return plan ? { ok: true, plan } : { ok: false, error: "error" };
  } catch {
    return { ok: false, error: "error" };
  }
}

/** Reads a Crew-bound Plan only after Social authority supplied its stable owner account. */
export async function socialBoundPlanStateResult(
  id: string,
  expectedOwnerAccountId: string,
): Promise<PlanStateLookupResult> {
  if (!isPlanId(id) || !isPlanId(expectedOwnerAccountId)) {
    return { ok: true, plan: null };
  }
  if (!isSupabaseConfigured()) return { ok: false, error: "error" };
  try {
    return {
      ok: true,
      plan: await readSupabasePlanState(id, expectedOwnerAccountId),
    };
  } catch {
    return { ok: false, error: "error" };
  }
}

/** Distinguishes a genuinely absent completion from a configured-store outage. */
export async function planCompletionResult(id: string): Promise<PlanCompletionLookupResult> {
  if (!isPlanId(id)) return { ok: true, completion: null };
  if (!isSupabaseConfigured()) return { ok: true, completion: await memoryPlanStore.getCompletion(id) };
  try {
    const boundary = await supabaseLegacyPlanExists(id);
    if (!boundary.ok) return boundary;
    if (!boundary.exists) return { ok: true, completion: null };
    const { data, error } = await requireSupabaseAdmin().from(COMPLETIONS)
      .select(PLAN_COMPLETION_SELECT)
      .eq("plan_id", id)
      .maybeSingle();
    if (error) return { ok: false, error: "error" };
    return { ok: true, completion: data ? await revalidateCompletion(completionFromRow(data as Record<string, unknown>)) : null };
  } catch {
    return { ok: false, error: "error" };
  }
}

export function planStore(): PlanStore {
  return selectStore(memoryPlanStore, supabasePlanStore);
}

export async function replayPlanCreation(key: string, requestHash: string): Promise<PlanCreateResult | null> {
  try {
    const store = planStore();
    const keyHash = planIdempotencyDigest("plan-create-key", key);
    let receipt: { requestHash: string | null; planId: string } | undefined;
    if (store === memoryPlanStore) {
      receipt = planMemory.createRequests.get(keyHash);
    } else {
      const { data, error } = await requireSupabaseAdmin().from(PLANS)
        .select("id,creation_request_hash").eq("creation_key_hash", keyHash).maybeSingle();
      if (error) return { ok: false, error: "error" };
      if (data) receipt = { requestHash: data.creation_request_hash, planId: data.id };
    }
    if (!receipt) return null;
    if (receipt.requestHash !== requestHash || receipt.planId !== planIdempotentUuid("plan-create-id", key)) {
      return { ok: false, error: "conflict" };
    }
    const plan = await store.get(receipt.planId);
    return plan
      ? { ok: true, plan, memberToken: planIdempotencyDigest("plan-create-token", key), role: "host", created: false }
      : { ok: false, error: "error" };
  } catch {
    return { ok: false, error: "error" };
  }
}

export function __resetMemoryPlans(): void {
  memoryPlans.clear();
  memoryPlanLiveLocations.clear();
  memoryPlanLiveLocationStops.clear();
  planMemory.createRequests.clear();
  planMemory.joinRequests.clear();
  planMemory.actionRequests.clear();
  planMemory.inviteTokens.clear();
  planMemory.sequence = 0;
}

export type PlanMembershipClaimOutcome =
  | "claimed"
  | "already_claimed"
  | "conflict"
  | "not_found";

/** Atomically bind one memory-store Plan membership to one auth account. */
export function claimMemoryPlanMembership(
  planId: string,
  memberId: string,
  userId: string,
): PlanMembershipClaimOutcome {
  const plan = memoryPlans.get(planId);
  const member = plan?.crew.find((row) => row.id === memberId);
  if (!plan || !member || !userId) return "not_found";
  if (
    plan.crew.some(
      (row) => row.id !== memberId && row.userId === userId,
    )
  ) {
    return "conflict";
  }
  const host = plan.crew[0]?.id === memberId;
  if (member.userId && member.userId !== userId) return "conflict";
  if (host && plan.ownerUserId && plan.ownerUserId !== userId) return "conflict";

  const alreadyClaimed =
    member.userId === userId && (!host || plan.ownerUserId === userId);
  member.userId = userId;
  if (host) plan.ownerUserId = userId;
  return alreadyClaimed ? "already_claimed" : "claimed";
}

export async function reconcileMemoryPlanAccountJoin(
  planId: string,
  key: string,
  name: string,
  collaborationAuthorized: boolean,
  userId: string,
): Promise<PlanJoinResult | null> {
  if (isSupabaseConfigured() || !isPlanId(planId) || !isPlanIdempotencyKey(key) || !userId) return null;
  const plan = memoryPlans.get(planId);
  if (!plan) return null;
  const keyHash = planIdempotencyDigest(`plan-join-key:${planId}`, key);
  const replay = planMemory.joinRequests.get(`${planId}:${keyHash}`);
  if (!replay) return null;
  const anonymousRequestHash = planRequestDigest({ name, collaborationAuthorized });
  const accountRequestHash = planRequestDigest({ name, collaborationAuthorized, userId });
  if (replay.requestHash !== anonymousRequestHash && replay.requestHash !== accountRequestHash) {
    return { ok: false, error: "conflict" };
  }
  const member = plan.crew.find((candidate) => candidate.id === replay.memberId);
  if (!member) return { ok: false, error: "error" };
  const previousToken = planIdempotencyDigest(`plan-join-token:${planId}`, key);
  const memberToken = planAccountMemberToken(planId, userId);
  if (member.tokenHash !== hashPlanMemberToken(previousToken) && member.tokenHash !== hashPlanMemberToken(memberToken)) return { ok: false, error: "conflict" };
  if (member.userId && member.userId !== userId) return { ok: false, error: "conflict" };
  const claim = claimMemoryPlanMembership(planId, member.id, userId);
  if (claim === "conflict") return { ok: false, error: "account_conflict" };
  if (claim === "not_found") return { ok: false, error: "error" };
  member.tokenHash = hashPlanMemberToken(memberToken);
  replay.requestHash = accountRequestHash;
  return {
    ok: true,
    plan: await publicValidatedState(plan),
    memberToken,
    role: "guest",
    collaborationAuthorized: member.collaborationAuthorized,
  };
}

/** Test/dev seam: stamp a crew member's auth user (mirrors plan_crew_members.user_id). */
export function __linkMemoryPlanMemberUser(
  planId: string,
  memberId: string,
  userId: string,
): boolean {
  const plan = memoryPlans.get(planId);
  if (!plan) return false;
  const member = plan.crew.find((row) => row.id === memberId);
  if (!member) return false;
  if (member.userId && member.userId !== userId) return false;
  // One account holds one seat in a Plan. Production enforces that with the
  // partial unique index plan_crew_members_plan_user_unique_idx on
  // (plan_id, user_id) where user_id is not null, so the memory backend has to
  // refuse the same second seat or a keyless run would accept a membership the
  // durable store rejects, and the two backends would disagree about the law.
  const seatTaken = plan.crew.some(
    (row) => row.id !== memberId && row.userId === userId,
  );
  if (seatTaken) return false;
  member.userId = userId;
  return true;
}

/** Test/dev seam: stamp the plan owner (mirrors plans.owner_user_id). */
export function __setMemoryPlanOwnerUserId(planId: string, userId: string): boolean {
  const plan = memoryPlans.get(planId);
  if (!plan) return false;
  if (plan.ownerUserId && plan.ownerUserId !== userId) return false;
  plan.ownerUserId = userId;
  const host = plan.crew[0];
  if (host && !host.userId) host.userId = userId;
  return true;
}

/** Internal memory read of the host account, using the membership role order. */
export function memoryPlanHostUserId(planId: string): string | null {
  return memoryPlans.get(planId)?.crew[0]?.userId ?? null;
}

/** Internal memory read of every crew seat an account has claimed. */
export function memoryPlanCrewUserIds(
  planId: string,
): Array<{ memberId: string; userId: string }> {
  const plan = memoryPlans.get(planId);
  if (!plan) return [];
  return plan.crew
    .filter((member): member is MemoryMember & { userId: string } => Boolean(member.userId))
    .map((member) => ({ memberId: member.id, userId: member.userId }));
}

/** Whether an account's live memory seat already collaborates. */
export function memoryAccountSeatCollaborates(planId: string, userId: string): boolean {
  return memoryPlans.get(planId)?.crew.some((member) => member.userId === userId && member.collaborationAuthorized) ?? false;
}

export function __listMemoryPlanMemberUserIds(
  planId: string,
): Array<{ memberId: string; userId: string }> {
  return memoryPlanCrewUserIds(planId);
}

/** Rotate one account-owned memory membership without creating another seat. */
export function recoverMemoryPlanMembership(
  planId: string,
  userId: string,
  memberToken: string,
): PlanMemberIdentity | null {
  const plan = memoryPlans.get(planId);
  if (!plan || !userId || !memberToken) return null;
  const memberIndex = plan.crew.findIndex((member) => member.userId === userId);
  const member = plan.crew[memberIndex];
  if (!member) return null;
  member.tokenHash = hashPlanMemberToken(memberToken);
  member.updatedAt = stamp();
  return {
    memberId: member.id,
    role: memberIndex === 0 ? "host" : "guest",
    collaborationAuthorized: memberIndex === 0 || member.collaborationAuthorized,
  };
}

export type PlanInviteTokenLookupResult = { ok: true; planId: string | null } | { ok: false; error: "error" };

/**
 * Resolves the public invite token in an app/invite/[token] URL to its plan
 * id. The token is a bearer-capability slug, not a secret validated against a
 * hash — matches plans.invite_token, which is stored in clear text so the
 * host can keep reading the same link back (see migration 0081). Distinguishes
 * a genuinely unknown token from a store outage, matching planStateResult.
 */
export async function resolvePlanIdByInviteToken(rawToken: unknown): Promise<PlanInviteTokenLookupResult> {
  if (typeof rawToken !== "string") return { ok: true, planId: null };
  const token = rawToken.trim().toLowerCase();
  if (!CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token)) return { ok: true, planId: null };
  if (!isSupabaseConfigured()) return { ok: true, planId: planMemory.inviteTokens.get(token) ?? null };
  try {
    const { data, error } = await requireSupabaseAdmin().from(PLANS).select("id")
      .eq("invite_token", token)
      .maybeSingle();
    if (error) return { ok: false, error: "error" };
    return { ok: true, planId: data ? String(data.id) : null };
  } catch {
    return { ok: false, error: "error" };
  }
}

export type PlanInviteTokenResult = { ok: true; inviteToken: string | null } | { ok: false; error: "error" };

/** The host-facing lookup: a plan's own invite token, to build its share URL. */
export async function planInviteToken(id: string): Promise<PlanInviteTokenResult> {
  if (!isPlanId(id)) return { ok: true, inviteToken: null };
  if (!isSupabaseConfigured()) return { ok: true, inviteToken: memoryPlans.get(id)?.inviteToken ?? null };
  try {
    const { data, error } = await requireSupabaseAdmin().from(PLANS).select("invite_token")
      .eq("id", id)
      .maybeSingle();
    if (error) return { ok: false, error: "error" };
    return { ok: true, inviteToken: data && typeof data.invite_token === "string" ? data.invite_token : null };
  } catch {
    return { ok: false, error: "error" };
  }
}

/**
 * Host-only rotation: mints a fresh invite token for the plan, invalidating
 * the old /invite/[token] link immediately. Same format as the DB column
 * default (migration 0081, encode(gen_random_bytes(16), 'hex')) — mirrors
 * mintInviteToken() rather than calling a SQL function, since a JS-minted
 * hex value satisfies the same unique + format constraint either way.
 */
export async function rotateInviteToken(id: string): Promise<PlanInviteTokenResult> {
  if (!isPlanId(id)) return { ok: true, inviteToken: null };
  const token = mintInviteToken();
  if (!isSupabaseConfigured()) {
    const plan = memoryPlans.get(id);
    if (!plan) return { ok: true, inviteToken: null };
    planMemory.inviteTokens.delete(plan.inviteToken);
    plan.inviteToken = token;
    planMemory.inviteTokens.set(token, id);
    return { ok: true, inviteToken: token };
  }
  try {
    const { data, error } = await requireSupabaseAdmin().from(PLANS).update({ invite_token: token })
      .eq("id", id)
      .select("invite_token")
      .maybeSingle();
    if (error) return { ok: false, error: "error" };
    return { ok: true, inviteToken: data && typeof data.invite_token === "string" ? data.invite_token : null };
  } catch {
    return { ok: false, error: "error" };
  }
}

export function readMemoryPlanShortlist(id: string, inviteToken?: string) {
  const plan = memoryPlans.get(id);
  if (!plan || (inviteToken && inviteToken !== plan.inviteToken)) return null;
  return plan.shortlist ? {
    shortlist: structuredClone(plan.shortlist),
    organiserId: plan.shortlist.organiserId,
    inviteToken: plan.inviteToken,
  } : null;
}

export function saveMemoryShortlistOptions(id: string, previous: ShortlistOption[], options: ShortlistOption[]): boolean {
  const shortlist = memoryPlans.get(id)?.shortlist;
  if (!shortlist || JSON.stringify(shortlist.options) !== JSON.stringify(previous)) return false;
  shortlist.options = structuredClone(options);
  return true;
}

export function mutateMemoryPlanShortlist(id: string, mutation: ShortlistMutation) {
  const plan = memoryPlans.get(id);
  if (!plan?.shortlist) return { status: "missing" as const };
  if (mutation.kind === "vote" && plan.inviteToken !== mutation.token) return { status: "missing" as const };
  if (mutation.kind === "confirm"
      && (plan.crew[0]?.id !== mutation.hostId || plan.shortlist.organiserId !== mutation.hostId)) {
    return { status: "forbidden" as const };
  }
  const result = transitionShortlist(plan.shortlist, mutation, Date.now());
  if (result.status === "saved") {
    plan.shortlist = { ...result.shortlist, organiserId: plan.shortlist.organiserId };
    if (mutation.kind === "confirm") {
      const chosen = plan.shortlist.options.find((option) => option.venueId === mutation.venueId)!;
      plan.stops = [{ position: 0, venueId: chosen.venueId, venueName: chosen.venueName }];
      plan.plan.startTime = mutation.startTime;
      plan.plan.routeRevision = Number(plan.plan.routeRevision ?? 1) + 1;
    }
  }
  return result;
}
