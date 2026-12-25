// The ONE Context.dev wrapper for server-side web reads.
//
// EVERY call this codebase makes to Context.dev goes through here. The official
// SDK (`context.dev`, pinned) is the transport, so endpoint paths, parameter
// names and response shapes come from the vendor rather than from a hand-rolled
// copy of them; what this module owns is the part the SDK cannot know about:
// the key, the retry policy, the per-run credit budget, and the PERMISSION
// GATE.
//
// THE GATE IS THE POINT. Context.dev is a FETCH LAYER, NEVER A PERMISSION. A
// URL reaches the network only when `lib/harvest/sourcePolicy.ts` does not
// refuse its host AND either that table already records a permission for the
// host or the caller hands in the live robots check from
// `lib/harvest/robots.ts`. A refusal costs no credit, because the guard runs
// before anything is sent.
//
// Key is read at call time, never logged. Without CONTEXT_DEV_API_KEY every
// call answers { status: "not-configured" } and sends nothing. Retries honour
// Retry-After on 429 and bounded backoff on 408/5xx; validation answers (4xx
// except 408/429) are returned immediately and never retried.
//
// This module carries NO `server-only` marker, for the same reason
// lib/harvest/firecrawl.ts carries none: a plain-node CLI
// (scripts/whatson/contextDevHarvest.mjs) imports it, and `server-only`
// resolves to a module that THROWS on import outside a React Server Component.
// Nothing in app code imports it. If an app caller appears,
// `__tests__/serverOnlyGuard.test.ts` is where to demand the door.
//
// Docs: https://docs.context.dev (append .md to any page for Markdown).

import ContextDev, { APIError } from "context.dev";

import type { RobotsChecker } from "./harvest/robots.ts";
import { hasRecordedHarvestPermission, isHarvestableOperatorUrl } from "./harvest/sourcePolicy.ts";

const CONTEXT_DEV_API_BASE = "https://api.context.dev/v1";

export const CONTEXT_DEV_MAX_ATTEMPTS = 3;

const CONTEXT_DEV_RETRY_BASE_DELAY_MS = 2_000;

const CONTEXT_DEV_REQUEST_TIMEOUT_MS = 60_000;

/**
 * The longest a provider-chosen `Retry-After` may park this run.
 *
 * The request timeout does not bound this wait, because the wait sits BETWEEN
 * requests. A 429 answering `Retry-After: 3600` is an ordinary shape for a rate
 * limited API, and honouring it verbatim would park a scheduled refresh for an
 * hour per retry. Past this ceiling the answer is that we are rate limited,
 * which the next scheduled run can act on, rather than a job that hangs.
 */
export const CONTEXT_DEV_MAX_RETRY_AFTER_MS = 30_000;

export type ContextDevBudget = {
  /** Requests this run may send in total. */
  readonly limit: number;
  spent(): number;
  remaining(): number;
  /**
   * Reserve one request. Returns false when the run's cap is reached, in which
   * case the caller must NOT send anything.
   */
  take(): boolean;
};

export function createContextDevBudget(limit: number): ContextDevBudget {
  const ceiling = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  let spent = 0;
  return {
    limit: ceiling,
    spent: () => spent,
    remaining: () => Math.max(0, ceiling - spent),
    take: () => {
      if (spent >= ceiling) return false;
      spent += 1;
      return true;
    },
  };
}

export type ContextDevFailure = {
  code: string;
  message: string;
  retryable: boolean;
  statusCode?: number;
};

type ContextDevNotConfigured = { status: "not-configured" };

type ContextDevError = { status: "error"; error: ContextDevFailure };

type ContextDevScrapeOk = {
  status: "ok";
  url: string;
  markdown: string;
};

export type ContextDevScrapeResult = ContextDevNotConfigured | ContextDevScrapeOk | ContextDevError;

export type ContextDevCallOptions = {
  /**
   * How old a cached answer may be before Context.dev refetches the page. Pass
   * it whenever freshness is part of the claim the answer will carry; 0 forces a
   * live read.
   */
  maxAgeMs?: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  timeoutMs?: number;
  /** Shared per-run request ceiling. Absent means this call is uncapped. */
  budget?: ContextDevBudget;
  /**
   * The live robots check for a host this repository has not already recorded a
   * permission for. Required for such a host: without it the call is refused
   * unread, because a fetch layer may not stand in for a permission.
   */
  robots?: RobotsChecker;
};

export function contextDevApiKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = env.CONTEXT_DEV_API_KEY?.trim();
  return key ? key : null;
}

export function isContextDevConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return contextDevApiKey(env) !== null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function parseRetryAfterMs(header: string | null | undefined): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) return Math.ceil(asSeconds * 1000);
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) return Math.max(0, asDate - Date.now());
  return null;
}

function failureFromApiError(error: APIError): ContextDevFailure {
  const status = typeof error.status === "number" ? error.status : undefined;
  const envelope = error.error as { error?: unknown; error_code?: unknown; message?: unknown } | undefined;
  const message =
    (typeof envelope?.error === "string" && envelope.error) ||
    (typeof envelope?.message === "string" && envelope.message) ||
    (status === undefined ? error.message : `Context.dev returned ${status}.`);
  const code =
    (typeof envelope?.error_code === "string" && envelope.error_code) ||
    (status === undefined
      ? "NETWORK"
      : status === 429
        ? "RATE_LIMITED"
        : status >= 500
          ? "PROVIDER_UNAVAILABLE"
          : "INVALID_REQUEST");
  return {
    code,
    message,
    // A status we could not read is a transport fault, which is retryable for
    // the same reason a 5xx is: it says nothing about the request.
    retryable: status === undefined ? true : isRetryableStatus(status),
    ...(status === undefined ? {} : { statusCode: status }),
  };
}

type AttemptOk<T> = { kind: "value"; value: T };
type AttemptFail = {
  kind: "fail";
  failure: ContextDevFailure;
  retry: boolean;
  retryAfter?: string | null;
};
type Attempt<T> = AttemptOk<T> | AttemptFail;

async function withRetries<T>(
  attemptOnce: () => Promise<Attempt<T>>,
  options: ContextDevCallOptions,
): Promise<T | ContextDevError> {
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const maxAttempts = Math.max(1, options.maxAttempts ?? CONTEXT_DEV_MAX_ATTEMPTS);
  const budget = options.budget;
  let last: ContextDevFailure | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (budget && !budget.take()) {
      const spent = `Run budget of ${budget.limit} Context.dev requests is spent.`;
      // A ceiling reached BEFORE anything was sent is the whole finding. A
      // ceiling reached between retries is not: the upstream failure that
      // caused the retry is the actionable one, so it stays the answer and the
      // budget rides along as the reason no further attempt was made.
      if (last) {
        return {
          status: "error",
          error: { ...last, message: `${last.message} ${spent} No further attempt was made.` },
        };
      }
      return {
        status: "error",
        error: { code: "BUDGET_EXHAUSTED", message: spent, retryable: false },
      };
    }
    const result = await attemptOnce();
    if (result.kind === "value") {
      return result.value;
    }
    last = result.failure;
    if (!result.retry || attempt === maxAttempts) break;
    const retryAfter =
      result.failure.statusCode === 429 ? parseRetryAfterMs(result.retryAfter ?? null) : null;
    if (retryAfter !== null && retryAfter > CONTEXT_DEV_MAX_RETRY_AFTER_MS) {
      last = {
        ...result.failure,
        retryable: false,
        message:
          `${result.failure.message} Retry-After asks for ${Math.ceil(retryAfter / 1000)}s, ` +
          `past the ${Math.round(CONTEXT_DEV_MAX_RETRY_AFTER_MS / 1000)}s ceiling, so this run ` +
          "stopped instead of waiting.",
      };
      break;
    }
    await sleepImpl(retryAfter ?? CONTEXT_DEV_RETRY_BASE_DELAY_MS * attempt);
  }

  return {
    status: "error",
    error: last ?? {
      code: "PROVIDER_UNAVAILABLE",
      message: "Context.dev request failed.",
      retryable: false,
    },
  };
}

function contextDevClient(apiKey: string, options: ContextDevCallOptions): ContextDev {
  return new ContextDev({
    apiKey,
    baseURL: CONTEXT_DEV_API_BASE,
    timeout: options.timeoutMs ?? CONTEXT_DEV_REQUEST_TIMEOUT_MS,
    // OUR retry policy is the only one. The SDK's own retries would spend
    // budget this module never counted and would wait on a schedule that
    // ignores the Retry-After ceiling above.
    maxRetries: 0,
    ...(options.fetchImpl ? { fetch: options.fetchImpl } : {}),
  });
}

/**
 * Send one SDK call and classify its outcome the way `withRetries` expects.
 *
 * `emptyBody` is what a 2xx that carried nothing useful is called. It is never
 * retried: the page answered, and asking it the same question again does not
 * change what it states.
 */
async function attempt<Raw, Value>(
  send: () => Promise<Raw>,
  read: (raw: Raw) => Value | null,
  emptyBody: string,
): Promise<Attempt<Value>> {
  try {
    const raw = await send();
    const value = raw == null ? null : read(raw);
    if (value === null) {
      return {
        kind: "fail",
        failure: { code: "EMPTY_BODY", message: emptyBody, retryable: false },
        retry: false,
      };
    }
    return { kind: "value", value };
  } catch (error) {
    if (error instanceof APIError) {
      const failure = failureFromApiError(error);
      return {
        kind: "fail",
        failure,
        retry: failure.retryable,
        retryAfter: error.headers?.get("retry-after") ?? null,
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    const aborted = error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
    return {
      kind: "fail",
      failure: { code: aborted ? "TIMEOUT" : "NETWORK", message, retryable: true },
      retry: true,
    };
  }
}

/**
 * Why a URL may not be read, or null when it may.
 *
 * PURE and network-free, so a refusal costs nothing. This is the half of the
 * gate that can never be turned off: a host `lib/harvest/sourcePolicy.ts`
 * refuses is refused here whatever else a caller passes.
 */
export function contextDevUrlRefusal(url: string, options: ContextDevCallOptions = {}): ContextDevFailure | null {
  if (!isHarvestableOperatorUrl(url)) {
    return {
      code: "SOURCE_REFUSED",
      message:
        `lib/harvest/sourcePolicy.ts refuses ${url}. Context.dev is a fetch layer, ` +
        "never a permission, so nothing was sent.",
      retryable: false,
    };
  }
  if (!hasRecordedHarvestPermission(url) && !options.robots) {
    return {
      code: "ROBOTS_UNCHECKED",
      message:
        `No recorded permission covers ${url} and no live robots check was supplied, ` +
        "so nothing was sent. Pass `robots: createRobotsChecker()`.",
      retryable: false,
    };
  }
  return null;
}

/**
 * Run the whole gate for one URL: the pure refusal above, then the live robots
 * answer when the caller brought one.
 *
 * Both halves run BEFORE a credit is spent, and a host we could not read a
 * rules file for is a refusal rather than a silent yes - the rule
 * `lib/harvest/robots.ts` already owns, asked here rather than restated.
 */
async function gate(url: string, options: ContextDevCallOptions): Promise<ContextDevError | null> {
  const refusal = contextDevUrlRefusal(url, options);
  if (refusal) return { status: "error", error: refusal };
  if (!options.robots) return null;
  const decision = await options.robots(url);
  if (decision.allowed) return null;
  return {
    status: "error",
    error: {
      code: "ROBOTS_REFUSED",
      message: `${decision.reason}: ${decision.evidence}`,
      retryable: false,
    },
  };
}

/** The shape every URL-taking call shares: key, gate, then the retried send. */
async function guardedCall<T>(
  url: string,
  options: ContextDevCallOptions,
  run: (client: ContextDev) => Promise<Attempt<T>>,
): Promise<ContextDevNotConfigured | ContextDevError | T> {
  const apiKey = contextDevApiKey(options.env ?? process.env);
  if (!apiKey) return { status: "not-configured" };
  const refused = await gate(url, options);
  if (refused) return refused;
  const client = contextDevClient(apiKey, options);
  return withRetries(() => run(client), options);
}

function positiveMaxAge(options: ContextDevCallOptions): number | undefined {
  return options.maxAgeMs === undefined ? undefined : Math.max(0, options.maxAgeMs);
}

/** Scrape one page to Markdown. 1 credit. */
export async function scrapeMarkdown(
  url: string,
  options: ContextDevCallOptions = {},
): Promise<ContextDevScrapeResult> {
  return guardedCall<ContextDevScrapeOk>(url, options, (client) =>
    attempt(
      () => client.web.scrape({ url, formats: { markdown: true }, maxAgeMs: positiveMaxAge(options) }),
      (body) =>
        body.markdown?.success === true && typeof body.markdown.data === "string"
          ? { status: "ok" as const, url: typeof body.url === "string" && body.url ? body.url : url, markdown: body.markdown.data }
          : null,
      "Scrape returned no markdown.",
    ),
  );
}

/** Read the account before an authorized harvest. This endpoint costs no credits. */
export async function contextDevUsage(options: ContextDevCallOptions = {}) {
  const apiKey = contextDevApiKey(options.env ?? process.env);
  if (!apiKey) return { status: "not-configured" as const };
  const client = contextDevClient(apiKey, options);
  return withRetries(() => attempt(
    () => client.get<{ credits_remaining: number; next_refill: unknown }>("/org/usage", {}),
    (body) => Number.isInteger(body.credits_remaining) && body.credits_remaining >= 0
      ? { status: "ok" as const, creditsRemaining: body.credits_remaining, nextRefill: body.next_refill }
      : null,
    "Usage returned no credit balance.",
  ), options);
}
