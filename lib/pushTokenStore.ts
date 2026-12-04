import "server-only";

// Push registry for the Capacitor shell and installed web app.
// ONE interface, TWO storage implementations (process-memory + Supabase
// public.push_tokens), same seam pattern as the other stores. A row is keyed by
// its opaque native token / serialized web subscription; re-registration is an
// idempotent last_seen_at refresh.
//
// Public registrations remain identity-free. Plan registrations have a separate
// account and session ownership boundary.

import { createHash } from "node:crypto";
import { memoryPlanCrewUserIds, planStateResult } from "@/lib/planStore";
import { admin, selectStore } from "@/lib/storeBackend";
import { decodeWebPushSubscription } from "@/lib/webPushSubscription";

export type PushPlatform = "ios" | "android" | "web";

export type PushTokenDTO = {
  token: string;
  platform: PushPlatform;
  createdAt: string;
  lastSeenAt: string;
};

export type PushTokenInput = { token: string; platform: PushPlatform };

export type PushTokenValidation =
  | { ok: true; input: PushTokenInput }
  | { ok: false; error: string };

export const MAX_TOKEN_LENGTH = 2_048;

/** Validate an untrusted { token, platform } payload from the shell. */
export function validatePushToken(raw: {
  token?: unknown;
  platform?: unknown;
}): PushTokenValidation {
  const token = typeof raw.token === "string" ? raw.token.trim() : "";
  if (!token) return { ok: false, error: "Device token is missing." };
  if (token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, error: `Token is too long (max ${MAX_TOKEN_LENGTH} characters).` };
  }
  const platform = raw.platform;
  if (platform !== "ios" && platform !== "android" && platform !== "web") {
    return { ok: false, error: "Platform must be ios, android or web." };
  }
  if (platform === "web" && !decodeWebPushSubscription(token)) {
    return { ok: false, error: "Web token must contain a valid push subscription." };
  }
  if (platform !== "web" && decodeWebPushSubscription(token)) {
    return { ok: false, error: "Web push subscriptions must use the web platform." };
  }
  return { ok: true, input: { token, platform } };
}

export type PushTokenStore = {
  /** Register (or refresh) a device token. Idempotent per token. */
  save(input: PushTokenInput): Promise<PushTokenDTO>;
  writePlanOwner(input: PushTokenInput, userId: string | null, sequence: number, sessionId?: string, expectedUserId?: string, generation?: number, expectedSessionId?: string, actorUserId?: string, actorSessionId?: string): Promise<{ applied: boolean; generation: number | null }>;
  planTargets(planId: string, userIds?: string[]): Promise<PushTokenInput[]>;
  planWebTargetsForAccount(userId: string): Promise<PushTokenInput[]>;
  accountTargets(userIds: readonly string[]): Promise<PushTokenInput[]>;
  claimPlanUpdate(eventId: string): Promise<boolean>;
  claimPlanStartAlert(planId: string, contentHash: string, venueId: string, startTime: string): Promise<boolean>;
  releasePlanStartAlert(planId: string, contentHash: string): Promise<void>;
  /** Public broadcast targets for lib/pushSender.ts.
   *  Registration scopes are documented in docs/WEB_PUSH.md. */
  list(): Promise<PushTokenDTO[]>;
  /** Remove a token the push provider reported invalid (APNs 410 /
   *  BadDeviceToken). Idempotent — deleting an absent token is a no-op. */
  delete(token: string): Promise<void>;
  invalidate(token: string): Promise<void>;
};

const TABLE = "push_tokens";
// PostgREST silently caps one response at the project's max-rows setting
// (hosted default 1000), so an unpaged list() reached only the oldest 1000
// devices and a broadcast skipped everyone after them. The read pages in
// chunks no larger than that default until a short page comes back.
export const PUSH_TOKEN_PAGE_ROWS = 1_000;

// ── Supabase implementation ──────────────────────────────────────────────────
const supabasePushTokenStore: PushTokenStore = {
  async claimPlanUpdate(eventId) {
    const { data, error } = await admin().from("plan_push_claims").upsert({ event_id: eventId }, { onConflict: "event_id", ignoreDuplicates: true }).select("event_id");
    if (error) throw error;
    return (data ?? []).length === 1;
  },
  async claimPlanStartAlert(planId, contentHash, venueId, startTime) {
    const { data, error } = await admin().rpc("claim_plan_start_alert", { p_plan_id: planId, p_content_hash: contentHash, p_venue_id: venueId, p_start_time: startTime });
    if (error) throw error;
    return data === true;
  },
  async releasePlanStartAlert(planId, contentHash) {
    const { error } = await admin().from("plan_start_alerts").delete().eq("plan_id", planId).eq("content_hash", contentHash);
    if (error) throw error;
  },
  async writePlanOwner(input, userId, sequence, sessionId, expectedUserId, generation, expectedSessionId, actorUserId, actorSessionId) {
    const { data, error } = await admin().rpc("plan_push_write_owner", { p_token_hash: createHash("sha256").update(input.token).digest("hex"), p_token: input.token, p_platform: input.platform, p_user_id: userId, p_session_id: sessionId ?? null, p_expected_user_id: expectedUserId ?? null, p_sequence: sequence, p_generation: generation ?? null, p_expected_session_id: expectedSessionId ?? null, p_actor_user_id: actorUserId ?? null, p_actor_session_id: actorSessionId ?? null });
    if (error) throw error;
    const row = data?.[0];
    return { applied: row?.applied === true, generation: typeof row?.generation === "number" && Number.isSafeInteger(row.generation) ? row.generation : null };
  },
  async planTargets(planId, userIds) {
    if (userIds && !userIds.length) return [];
    const { data, error } = userIds
      ? await admin().rpc("plan_push_permitted_targets", { p_plan_id: planId, p_user_ids: userIds })
      : await admin().rpc("plan_push_targets", { p_plan_id: planId });
    if (error) throw error;
    return (data ?? []).map((row: PushTokenInput) => ({ token: row.token, platform: row.platform }));
  },
  async planWebTargetsForAccount(userId) {
    const { data, error } = await admin().rpc("plan_push_account_web_targets", { p_user_id: userId });
    if (error) throw error;
    return (data ?? []).map(({ token }: { token: string }) => ({ token, platform: "web" as const }));
  },
  async accountTargets(userIds) {
    if (!userIds.length) return [];
    const { data, error } = await admin().rpc("account_push_targets", { p_user_ids: [...userIds] });
    if (error) throw error;
    return (data ?? []).map((row: PushTokenInput) => ({ token: row.token, platform: row.platform }));
  },
  async save(input) {
    const now = new Date().toISOString();
    const { data, error } = await admin()
      .from(TABLE)
      .upsert(
        { token: input.token, platform: input.platform, last_seen_at: now },
        { onConflict: "token" },
      )
      .select("token, platform, created_at, last_seen_at")
      .single();
    if (error) throw new Error(error.message);
    return {
      token: String(data.token),
      platform: data.platform === "web" ? "web" : data.platform === "android" ? "android" : "ios",
      createdAt: String(data.created_at),
      lastSeenAt: String(data.last_seen_at),
    };
  },
  async list() {
    const tokens: PushTokenDTO[] = [];
    for (let offset = 0; ; offset += PUSH_TOKEN_PAGE_ROWS) {
      // The token tiebreak gives offset paging a total order, so two rows
      // registered in the same instant can neither repeat nor be skipped.
      const { data, error } = await admin()
        .from(TABLE)
        .select("token, platform, created_at, last_seen_at")
        .order("created_at", { ascending: true })
        .order("token", { ascending: true })
        .range(offset, offset + PUSH_TOKEN_PAGE_ROWS - 1);
      if (error) throw new Error(error.message);
      const page = data ?? [];
      for (const row of page) {
        tokens.push({
          token: String(row.token),
          platform: row.platform === "web" ? "web" : row.platform === "android" ? "android" : "ios",
          createdAt: String(row.created_at),
          lastSeenAt: String(row.last_seen_at),
        });
      }
      if (page.length < PUSH_TOKEN_PAGE_ROWS) return tokens;
    }
  },
  async delete(token) {
    const { error } = await admin().from(TABLE).delete().eq("token", token);
    if (error) throw new Error(error.message);
  },
  async invalidate(token) {
    try {
      const { error } = await admin().from("plan_push_owners").update({ token: null, user_id: null, session_id: null }).eq("token", token);
      if (error) throw new Error(error.message);
    } finally {
      await this.delete(token);
    }
  },
};

// ── In-memory implementation ─────────────────────────────────────────────────
const memoryTokens = new Map<string, PushTokenDTO>();
const memoryPlanSessionGenerations = new Map<string, number>();
const memoryPlanClaims = new Set<string>();
const memoryPlanStartAlerts = new Map<string, string>();
type MemoryPlanOwner = { input: PushTokenInput; userId: string | null; sessionId?: string; sequence: number; generation: number };
const memoryPlanOwners = new Map<string, MemoryPlanOwner>();

function memoryAccountTargets(userIds: readonly string[]): PushTokenInput[] {
  return [...memoryPlanOwners.values()].filter(row => row.userId !== null && userIds.includes(row.userId)).map(row => row.input);
}

function memoryOwnerWriteAllowed(current: MemoryPlanOwner | undefined, userId: string | null, sequence: number, sessionId?: string, expectedUserId?: string, generation?: number, actorUserId?: string, actorSessionId?: string): boolean {
  if (!Number.isSafeInteger(sequence) || sequence < 1) return false;
  if (current && sequence <= current.sequence) return false;
  if (userId !== null) {
    if (!Number.isSafeInteger(generation) || generation !== (current?.generation ?? 0)) return false;
    if (current?.userId && (current.userId !== userId || current.sessionId !== sessionId)) return false;
  } else if (current?.userId && current.userId !== expectedUserId && (current.userId !== actorUserId || current.sessionId !== actorSessionId)) return false;
  return true;
}

export const memoryPushTokenStore: PushTokenStore = {
  async claimPlanUpdate(eventId) {
    if (memoryPlanClaims.has(eventId)) return false;
    memoryPlanClaims.add(eventId);
    return true;
  },
  async claimPlanStartAlert(planId, contentHash, venueId, startTime) {
    const state = await planStateResult(planId);
    if (!state.ok || !state.plan || state.plan.stops[0]?.venueId !== venueId || state.plan.plan.startTime !== startTime) return false;
    if (memoryPlanStartAlerts.get(planId) === contentHash) return false;
    memoryPlanStartAlerts.set(planId, contentHash);
    return true;
  },
  async releasePlanStartAlert(planId, contentHash) {
    if (memoryPlanStartAlerts.get(planId) === contentHash) memoryPlanStartAlerts.delete(planId);
  },
  async writePlanOwner(input, userId, sequence, sessionId, expectedUserId, generation, expectedSessionId, actorUserId, actorSessionId) {
    const current = memoryPlanOwners.get(input.token);
    const sessionKey = `${input.token}:${sessionId ?? userId}`;
    const pinned = memoryPlanSessionGenerations.get(sessionKey);
    if (userId && (!Number.isSafeInteger(generation) || (generation as number) < 0)) return { applied: false, generation: null };
    if (!memoryOwnerWriteAllowed(current, userId, sequence, sessionId, expectedUserId, pinned ?? generation, actorUserId, actorSessionId)) return { applied: false, generation: null };
    const nextGeneration = (current?.generation ?? 0) + (userId === null ? 1 : 0);
    memoryPlanOwners.set(input.token, { input, userId, sessionId, sequence, generation: nextGeneration });
    if (userId) memoryPlanSessionGenerations.set(sessionKey, nextGeneration);
    else {
      const departedUser = current?.userId ?? expectedUserId;
      const departedSession = current?.sessionId ?? expectedSessionId;
      if (departedUser) {
        const oldKey = `${input.token}:${departedSession ?? departedUser}`;
        if (!memoryPlanSessionGenerations.has(oldKey)) memoryPlanSessionGenerations.set(oldKey, nextGeneration - 1);
      }
      if (actorUserId) {
        const actorKey = `${input.token}:${actorSessionId ?? actorUserId}`;
        const actorGeneration = memoryPlanSessionGenerations.get(actorKey);
        if (actorUserId !== departedUser || actorSessionId !== departedSession || actorGeneration === undefined || actorGeneration === nextGeneration - 1) memoryPlanSessionGenerations.set(actorKey, nextGeneration);
      }
    }
    return { applied: true, generation: nextGeneration };
  },
  async planWebTargetsForAccount(userId) {
    const targets = memoryAccountTargets([userId]);
    return targets.filter(({ platform }) => platform === "web");
  },
  async planTargets(planId, userIds) {
    const members = memoryPlanCrewUserIds(planId).map(member => member.userId);
    return memoryAccountTargets(userIds ? members.filter(userId => userIds.includes(userId)) : members);
  },
  async accountTargets(userIds) {
    return memoryAccountTargets(userIds);
  },
  async save(input) {
    const now = new Date().toISOString();
    const existing = memoryTokens.get(input.token);
    const dto: PushTokenDTO = {
      token: input.token,
      platform: input.platform,
      createdAt: existing?.createdAt ?? now,
      lastSeenAt: now,
    };
    memoryTokens.set(input.token, dto);
    return dto;
  },
  async list() {
    return [...memoryTokens.values()];
  },
  async delete(token) {
    memoryTokens.delete(token);
  },
  async invalidate(token) {
    for (const owner of memoryPlanOwners.values()) {
      if (owner.input.token === token) {
        owner.userId = null;
        owner.sessionId = undefined;
      }
    }
    memoryTokens.delete(token);
  },
};

/** The single backend selection point (mirrors the other stores). */
export function pushTokenStore(): PushTokenStore {
  return selectStore(memoryPushTokenStore, supabasePushTokenStore);
}

/** Test-only: current in-memory registrations (insertion order). */
export function __listMemoryPushTokens(): PushTokenDTO[] {
  return [...memoryTokens.values()];
}

/** Test-only: clear the in-memory registry between cases. */
export function __resetMemoryPushTokens(): void {
  memoryTokens.clear();
  memoryPlanOwners.clear();
  memoryPlanSessionGenerations.clear();
  memoryPlanClaims.clear();
  memoryPlanStartAlerts.clear();
}
