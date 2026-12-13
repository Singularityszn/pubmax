import "server-only";

import { createHash } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { resolveClientIp } from "@/lib/clientIpTrust";
import { isDeployedProduction, isProductionBuildPhase } from "@/lib/deploymentEnv";
import { resolveSupabaseConfig, type SupabaseConfig } from "@/lib/supabaseConfig";
import type { Database } from "@/types/database";

/** Admin client checked against the generated public catalog. */
export type TypedSupabaseClient = SupabaseClient<Database>;

// Server-only Supabase admin client. Returns null when env is absent so every
// caller degrades to the in-memory store / static cache instead of crashing.
// No client-side client — all writes route through server handlers.
let cached: TypedSupabaseClient | null | undefined;

function resolveServerSupabaseConfig() {
  const isVercelProduction = process.env.VERCEL_ENV === "production";
  return resolveSupabaseConfig(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      requireHttps: isVercelProduction,
      expectedKeyRole: "secret",
      allowUnknownKeyRole: !isVercelProduction,
    },
  );
}

/**
 * The server's own Supabase URL and secret key, for the ONE lane that speaks to
 * a Supabase HTTP API supabase-js does not wrap for a server (the Realtime
 * broadcast endpoint, `lib/messagesBroadcast.server.ts`). Null when keyless.
 */
export function supabaseServerConfig(): SupabaseConfig | null {
  return resolveServerSupabaseConfig();
}

export function getSupabaseAdmin(): TypedSupabaseClient | null {
  if (cached) return cached;
  const config = resolveServerSupabaseConfig();
  if (!config) return null;
  cached = createClient<Database>(config.url, config.key, { auth: { persistSession: false } });
  return cached;
}

/**
 * Shared admin client for store implementations. Throws when Supabase is not
 * configured so a mis-selected durable backend fails loudly instead of NPE-ing
 * on a null client. Prefer this over each store's private `admin()` helper.
 */
export function requireSupabaseAdmin(): TypedSupabaseClient {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("Supabase not configured.");
  return client;
}

/**
 * The admin client with the catalog generic erased.
 *
 * Two dispatchers take a function name and a record the SQL function itself
 * checks (`lib/socialCrewStore.ts`, `lib/socialPostConsentStore.ts`). A
 * catalog-typed `.rpc` cannot accept that record. Every other caller uses
 * `requireSupabaseAdmin`, and each dispatcher holds its name union to
 * `keyof Database["public"]["Functions"]`.
 */
export function requireDynamicSupabaseAdmin(): SupabaseClient {
  return requireSupabaseAdmin();
}

export function isSupabaseConfigured(): boolean {
  return resolveServerSupabaseConfig() !== null;
}

export function requiresSupabaseStore(): boolean {
  // The production check comes FIRST, and every escape sits below it. A
  // deployed Vercel Production process must refuse the in-memory store however
  // it was started: NEXT_PHASE is an ordinary environment variable, a Vercel
  // dashboard variable applies to Build and Runtime alike, and one operator
  // setting it there used to return the whole app to the process-memory
  // fallback #1569 exists to refuse - answering 200 to writes that evaporate on
  // the next cold start. This ordering is the same rule PUBMAX_E2E_KEYLESS has
  // always followed: an escape hatch may not opt production into ephemeral
  // stores. A real Vercel Production build carries the keys, so
  // isSupabaseConfigured() is true and lib/storeBackend never reaches here.
  if (process.env.VERCEL_ENV === "production") return true;
  // A BUILD is not a runtime. `next build` sets NODE_ENV=production, so a
  // keyless runner satisfies isDeployedProduction() while it collects page data
  // and prerenders static pages - and lib/storeBackend's selectStore then threw
  // over /today, which reads the weather snapshot store at prerender. Nothing a
  // build writes can be lost, because no request exists yet. lib/serverEnv
  // already skips its startup assertions for exactly this reason and on exactly
  // this signal; both now read it from the one leaf that owns it. No CI job
  // here sets VERCEL_ENV at all, so a keyless build still falls through to this
  // line.
  if (isProductionBuildPhase()) return false;
  // Keep the runtime store guard aligned with lib/serverEnv's startup guard:
  // Playwright's production-style keyless server deliberately runs with
  // PUBMAX_E2E_KEYLESS=1 so local/mobile QA can exercise real write paths
  // against the in-memory stores. This helper controls storage only; trusted
  // signing has an independent fail-closed production policy.
  if (process.env.PUBMAX_E2E_KEYLESS === "1") return false;
  return isDeployedProduction();
}

export const STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET ?? "pint-drops";

// ── Durable rate limiting ────────────────────────────────────────────────────
// Backed by the rate_limits table + check_rate_limit RPC (migration 0003):
// one atomic round trip that prunes the window, records the hit, and returns
// the verdict. Limits mirror lib/pintDrops.ts so both limiters agree.

export const RATE_LIMIT_MAX = 8;
export const RATE_LIMIT_WINDOW_MS = 60_000;

/**
 * sha256(salt:ip), defined in the pure leaf `lib/rateLimitHash.ts` and
 * re-exported here so every existing caller keeps one import and one salt.
 */
export { hashIp } from "@/lib/rateLimitHash";

/**
 * sha256(salt:actorId) — the stable, unauthenticated actor identity stored as
 * `actor_hash` on reactions/comments/reports. The client sends an opaque random
 * id it minted once (lib/anonId.ts); we hash it here so the raw id never lands
 * in a table an attacker could scrape to correlate a device across drops. Uses
 * the SAME salt family as hashIp so a single ACTOR_HASH_SALT / RATE_LIMIT_SALT
 * rotation invalidates both. A blank/absent id hashes a stable "anon" sentinel
 * so a missing client id can never collapse every actor onto one empty hash by
 * accident — callers that need per-actor uniqueness should reject empties first.
 */
export function hashActor(actorId: string | null | undefined): string {
  const salt = process.env.ACTOR_HASH_SALT ?? process.env.RATE_LIMIT_SALT ?? "pubmax-actor";
  const id = typeof actorId === "string" && actorId.trim() ? actorId.trim() : "anon";
  return createHash("sha256").update(`${salt}:${id}`).digest("hex");
}

export type RateLimitDurableReason = "missing-rpc" | "error" | "no-client";

export type RateLimitDurableDetailed = {
  verdict: boolean | null;
  reason?: RateLimitDurableReason;
};

/** PostgREST / Postgres signals that `check_rate_limit` is not deployed yet. */
function isMissingRateLimitRpc(error: {
  message?: string;
  code?: string;
}): boolean {
  const code = error.code ?? "";
  // PGRST202 = function not in schema cache; 42883 = undefined_function.
  if (code === "PGRST202" || code === "42883") return true;
  const message = error.message ?? "";
  return /check_rate_limit/i.test(message) && /does not exist|Could not find the function|schema cache/i.test(message);
}

/**
 * Atomic check-and-increment against Supabase with a structured outcome so
 * callers can distinguish "no client" / "RPC missing" / generic error from a
 * real boolean verdict. `verdict` is true/false when the RPC answered, or null
 * when it could not. Failures are logged unless silence is requested.
 */
export async function checkRateLimitDurableDetailed(
  key: string,
  limit = RATE_LIMIT_MAX,
  windowMs = RATE_LIMIT_WINDOW_MS,
  signal?: AbortSignal,
  options?: { silent?: boolean },
): Promise<RateLimitDurableDetailed> {
  const admin = getSupabaseAdmin();
  if (!admin) return { verdict: null, reason: "no-client" };
  try {
    const request = admin.rpc("check_rate_limit", {
      p_key: key,
      p_limit: limit,
      p_window_ms: windowMs,
    });
    const { data, error } = await (signal ? request.abortSignal(signal) : request);
    if (error) {
      const reason: RateLimitDurableReason = isMissingRateLimitRpc(error)
        ? "missing-rpc"
        : "error";
      if (!options?.silent) console.error(
        `[rate-limit] durable limiter unavailable (${reason}) — failing open to in-memory:`,
        error.message,
      );
      return { verdict: null, reason };
    }
    return { verdict: data === true };
  } catch (err) {
    if (!options?.silent) console.error(
      "[rate-limit] durable limiter unavailable (error) — failing open to in-memory:",
      err instanceof Error ? err.message : err,
    );
    return { verdict: null, reason: "error" };
  }
}

/**
 * Atomic check-and-increment against Supabase. Returns true/false when the
 * RPC answered, or null when it could not (no client, RPC error, network) —
 * callers fall back to the in-memory limiter on null so a limiter outage can
 * never take down the write path.
 *
 * H3: that downgrade is FAIL-OPEN by design — writes must not 503 on a
 * limiter outage — but never silent: on Vercel each cold-start instance gets
 * a fresh in-memory budget, so the durable limiter is near-useless exactly
 * when it errors. Prefer `checkRateLimitDurableDetailed` when the caller needs
 * the failure reason (hybrid degraded path in `isLimited`).
 */
export async function checkRateLimitDurable(
  key: string,
  limit = RATE_LIMIT_MAX,
  windowMs = RATE_LIMIT_WINDOW_MS,
): Promise<boolean | null> {
  const { verdict } = await checkRateLimitDurableDetailed(key, limit, windowMs);
  return verdict;
}

/** Read admitted requests from the existing durable rolling window. Null means unknown. */
export async function readRateLimitDurableUsage(
  key: string,
  windowMs: number,
  signal: AbortSignal,
): Promise<number | null> {
  try {
    const admin = getSupabaseAdmin();
    if (!admin) return null;
    const { data, error } = await admin.from("rate_limits")
      .select("hits").eq("key", key).abortSignal(signal).maybeSingle();
    if (error || !data) return null;
    const cutoff = Date.now() - windowMs;
    const timestamps = data.hits.map((hit) => Date.parse(hit));
    if (timestamps.some((hit) => !Number.isFinite(hit))) return null;
    return timestamps.filter((hit) => hit > cutoff).length;
  } catch {
    return null;
  }
}

/**
 * Client IP for request-boundary use. Most callers immediately sha256-hash it
 * with hashIp for rate limits, so raw IPs are never stored or logged. The
 * consent-gated analytics route is the narrow exception: it validates the
 * address and forwards it to PostHog without writing it to PUBMAXX storage.
 *
 * The trust boundary is `lib/clientIpTrust.ts` and it is the whole of the rule:
 * a header the platform sets and overwrites first, and the RIGHT-MOST
 * `x-forwarded-for` entry only as the self-hosted fallback. The left-most entry
 * is never read, because it is the one value in the chain a caller can always
 * choose, and reading it let one machine mint an unlimited number of distinct
 * limiter buckets from a header.
 *
 * This value is still only ONE signal. An anonymous route that spends money
 * pairs it with the deployment-wide ceiling in `lib/paidSpendBudget.ts`, which
 * no header can widen; a write route pairs it with an account or contributor
 * identity. A limiter keyed on this address alone guards nothing an attacker
 * with a header cannot walk around.
 */
export function clientIp(request: Request): string {
  return resolveClientIp((name) => request.headers.get(name));
}
