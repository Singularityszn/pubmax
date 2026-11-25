// ONE interface, TWO storage implementations (process-memory + Supabase
// public.push_tokens), same seam pattern as the other stores. A row is keyed by
// its opaque native token / serialized web subscription; re-registration is an
// idempotent last_seen_at refresh.
//
import { admin, selectStore } from "@/lib/storeBackend";
import { decodeWebPushSubscription } from "@/lib/webPushSubscription";
import { planCrewUserIds } from "@/lib/planCrewIdentity";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";

export type PushPlatform = "ios" | "android" | "web";

export type PushTokenDTO = {
  token: string;
  platform: PushPlatform;
  createdAt: string;
  lastSeenAt: string;
};

export type PushTokenInput = { token: string; platform: PushPlatform };
export type PlanPushOwner = { profileId: string; sessionId: string };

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
  save(input: PushTokenInput, planOwner?: PlanPushOwner | null): Promise<PushTokenDTO>;
  setPlanOwner(token: string, owner: PlanPushOwner | null): Promise<void>;
  listForPlan(planId: string): Promise<PushTokenInput[]>;
  /** Public broadcast targets for lib/pushSender.ts.
   *  Registration scopes are documented in docs/WEB_PUSH.md. */
  list(): Promise<PushTokenDTO[]>;
  /** Remove a token the push provider reported invalid (APNs 410 /
   *  BadDeviceToken). Idempotent — deleting an absent token is a no-op. */
  delete(token: string): Promise<void>;
};

const TABLE = "push_tokens";
// PostgREST silently caps one response at the project's max-rows setting
// (hosted default 1000), so an unpaged list() reached only the oldest 1000
// devices and a broadcast skipped everyone after them. The read pages in
// chunks no larger than that default until a short page comes back.
export const PUSH_TOKEN_PAGE_ROWS = 1_000;

// ── Supabase implementation ──────────────────────────────────────────────────
const supabasePushTokenStore: PushTokenStore = {
  async save(input, planOwner = null) {
    const now = new Date().toISOString();
    const { data, error } = await admin()
      .from(TABLE)
      .upsert(
        {
          token: input.token, platform: input.platform, last_seen_at: now,
          owner_profile_id: planOwner?.profileId ?? null,
          owner_session_id: planOwner?.sessionId ?? null,
        },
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
  async setPlanOwner(token, owner) {
    const { error } = await admin().from(TABLE).update({
      owner_profile_id: owner?.profileId ?? null,
      owner_session_id: owner?.sessionId ?? null,
    }).eq("token", token);
    if (error) throw new Error(error.message);
  },
  async listForPlan(planId) {
    const tokens: PushTokenInput[] = [];
    for (let offset = 0; ; offset += PUSH_TOKEN_PAGE_ROWS) {
      const { data, error } = await admin().rpc("plan_push_targets", { p_plan_id: planId })
        .range(offset, offset + PUSH_TOKEN_PAGE_ROWS - 1);
      if (error) throw new Error(error.message);
      const page = data ?? [];
      for (const row of page) {
        if (row.platform === "ios" || row.platform === "android" || row.platform === "web") {
          tokens.push({ token: String(row.token), platform: row.platform });
        }
      }
      if (page.length < PUSH_TOKEN_PAGE_ROWS) return tokens;
    }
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
};

// ── In-memory implementation ─────────────────────────────────────────────────
const memoryTokens = new Map<string, PushTokenDTO>();
const memoryPlanOwners = new Map<string, PlanPushOwner>();

export const memoryPushTokenStore: PushTokenStore = {
  async save(input, planOwner = null) {
    const now = new Date().toISOString();
    const existing = memoryTokens.get(input.token);
    const dto: PushTokenDTO = {
      token: input.token,
      platform: input.platform,
      createdAt: existing?.createdAt ?? now,
      lastSeenAt: now,
    };
    memoryTokens.set(input.token, dto);
    if (planOwner) memoryPlanOwners.set(input.token, planOwner);
    else memoryPlanOwners.delete(input.token);
    return dto;
  },
  async setPlanOwner(token, owner) {
    if (!memoryTokens.has(token)) return;
    if (owner) memoryPlanOwners.set(token, owner);
    else memoryPlanOwners.delete(token);
  },
  async listForPlan(planId) {
    const crew = await planCrewUserIds(planId);
    if (!crew.ok) return [];
    const users = new Set(crew.value.map((seat) => seat.userId));
    const targets: PushTokenInput[] = [];
    for (const [token, owner] of memoryPlanOwners) {
      const profile = await profileStore().getById(owner.profileId);
      const registration = memoryTokens.get(token);
      if (registration && profile?.userId && !isProfileTombstoned(profile) && users.has(profile.userId)) {
        targets.push({ token, platform: registration.platform });
      }
    }
    return targets;
  },
  async list() {
    return [...memoryTokens.values()];
  },
  async delete(token) {
    memoryTokens.delete(token);
    memoryPlanOwners.delete(token);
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
}
