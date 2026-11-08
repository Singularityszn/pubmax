// The one PostHog feature-flag read both sides share. It sends the project
// token and one pseudonymous distinct id, nothing else: no person properties,
// no URL and no account id, so a flag read reveals less than a pageview.
//
// It fails closed to the caller's default. A missing answer, a network error,
// a timeout, a refusal, a quota limit or a flag PostHog failed to compute all
// read as "PostHog did not say", and the default stands.

import { isAnonymousAnalyticsId } from "@/lib/analyticsIdentity";

/** The fixed distinct id for a flag that does not depend on who is asking. */
export const SERVER_FLAG_DISTINCT_ID = "pubmaxx-server";

export type PosthogFlags = ReadonlyMap<string, boolean>;

export type PosthogFlagsRequest = {
  url: string;
  token: string;
  distinctId: string;
  fetcher: typeof fetch;
  timeoutMs: number;
};

/** Only a consented `anon_` id or the fixed server id may leave. */
export function flagDistinctIdAllowed(distinctId: string): boolean {
  return distinctId === SERVER_FLAG_DISTINCT_ID || isAnonymousAnalyticsId(distinctId);
}

/** Read the evaluated booleans out of a `/flags?v=2` answer. */
function parseFlags(body: unknown): PosthogFlags | null {
  if (!body || typeof body !== "object") return null;
  const { flags, quotaLimited, errorsWhileComputingFlags } = body as {
    flags?: unknown;
    quotaLimited?: unknown;
    errorsWhileComputingFlags?: unknown;
  };
  if (Array.isArray(quotaLimited) && quotaLimited.includes("feature_flags")) return null;
  if (!flags || typeof flags !== "object") return null;
  const values = new Map<string, boolean>();
  for (const [key, flag] of Object.entries(flags as Record<string, unknown>)) {
    const enabled = flag && typeof flag === "object" ? (flag as { enabled?: unknown }).enabled : undefined;
    // A flag PostHog could not compute this time is absent, not off.
    if (typeof enabled === "boolean" && !(errorsWhileComputingFlags === true && !enabled)) {
      values.set(key, enabled);
    }
  }
  return values;
}

/** One `/flags?v=2` request. Null whenever PostHog did not answer usefully. */
export async function fetchPosthogFlags(request: PosthogFlagsRequest): Promise<PosthogFlags | null> {
  if (!request.token || !flagDistinctIdAllowed(request.distinctId)) return null;
  try {
    const response = await request.fetcher(request.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ api_key: request.token, distinct_id: request.distinctId }),
      cache: "no-store",
      signal: AbortSignal.timeout(request.timeoutMs),
    });
    if (!response.ok) return null;
    return parseFlags(await response.json());
  } catch {
    return null;
  }
}

export function flagValue(flags: PosthogFlags | null, key: string, fallback: boolean): boolean {
  return flags?.get(key) ?? fallback;
}
