import "server-only";

import { capturePosthogServerEvent } from "@/lib/posthogServer";

/** Every scheduled job in vercel.json, by its route segment under /api/cron. */
export const CRON_JOBS = [
  "cheap-pint-ping",
  "enrich-city-pubs",
  "freshness-audit",
  "harvest-refresh",
  "moderate-social-interactions",
  "moderate-social-posts",
  "purge-pub-pal-turns",
  "purge-social-media",
  "reconcile-price-trust",
  "refresh-night-signals",
  "refresh-weather",
  "refresh-whats-on",
  "step-out-nudge",
] as const;
export type CronJob = (typeof CRON_JOBS)[number];

export const CRON_RUN_EVENT = "cron_run";
const CRON_DISTINCT_ID = "pubmaxx-cron";

type CronHandler = (request: Request) => Promise<Response>;

/** A 200 whose JSON body says `ok: false` is a job that ran and failed. */
async function reportsFailure(response: Response): Promise<boolean> {
  if (response.status >= 500) return true;
  if (!response.headers.get("content-type")?.includes("application/json")) return false;
  try {
    const body: unknown = await response.clone().json();
    return Boolean(body && typeof body === "object" && (body as { ok?: unknown }).ok === false);
  } catch {
    return false;
  }
}

function report(job: CronJob, outcome: "success" | "failure", status: number, startedAt: number): void {
  capturePosthogServerEvent({
    event: CRON_RUN_EVENT,
    distinctId: CRON_DISTINCT_ID,
    properties: {
      job,
      outcome,
      http_status: status,
      duration_ms: Math.max(0, Date.now() - startedAt),
    },
  });
}

/**
 * Wrap one cron route so each real run sends one `cron_run` event to PostHog:
 * the job, success or failure, the status and the duration, never a message.
 * A request the cron gate refuses (401 or 403) is not a run and sends nothing.
 */
export function withCronRun(job: CronJob, handler: CronHandler): CronHandler {
  return async (request) => {
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await handler(request);
    } catch (error) {
      report(job, "failure", 500, startedAt);
      throw error;
    }
    if (response.status === 401 || response.status === 403) return response;
    report(job, (await reportsFailure(response)) ? "failure" : "success", response.status, startedAt);
    return response;
  };
}
