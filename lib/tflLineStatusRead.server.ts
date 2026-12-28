import "server-only";

// Keyless TfL Line Status for the modes a Londoner heading home uses: one call
// for every line, stored server-side. The pure rules that read the answer are
// in lib/tflDisruption.ts.

import { log } from "@/lib/log";
import { discardBody } from "@/lib/responseBody";
import { lineStatusesFromBody, type RawLineStatus } from "@/lib/tflDisruption";

const TFL_HOST = "api.tfl.gov.uk";
// Modes whose lines appear in the relevance table. Do not add detail=true: the
// plain answer already carries every field read here, and the detailed one adds
// megabytes of stop and route lists that the Next data cache refuses to store.
const STATUS_MODES = "tube,dlr,elizabeth-line,overground";
// Line status moves, but not minute to minute for a "will this reshape my
// night" glance. Five minutes keeps it live while the Next data cache means a
// render does not wait for TfL.
const DISRUPTION_REVALIDATE_SECONDS = 300;
const CALL_TIMEOUT_MS = 9000;
// The Next data cache answers with the last stored answer, however old, while
// a refresh fails or is still running. A live notice must not outlive TfL's
// word by more than this. The stamp is the time TfL delivered the answer, and
// TfL's own cache can add up to a minute.
const STATUS_MAX_AGE_MS = 2 * DISRUPTION_REVALIDATE_SECONDS * 1000;
// After a failed direct read, the next ones wait. A page must not wait for a
// failing TfL on every load.
const DIRECT_READ_RETRY_MS = 60_000;

function statusUrl(): string {
  const base = `https://${TFL_HOST}/Line/Mode/${STATUS_MODES}/Status`;
  const key = process.env.TFL_APP_KEY;
  return key ? `${base}?app_key=${encodeURIComponent(key)}` : base;
}

type StatusAnswer = { answeredAtMs: number; statuses: RawLineStatus[] | null };

// Null when TfL could not be read: network, timeout, non-2xx or bad JSON.
async function readStatus(cache: RequestInit): Promise<StatusAnswer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  try {
    const res = await fetch(statusUrl(), {
      headers: {
        accept: "application/json",
        "user-agent": "PubMaxxing/1.0 (+https://pubmaxxing.com)",
      },
      ...cache,
      signal: cache.signal ? AbortSignal.any([controller.signal, cache.signal]) : controller.signal,
    });
    if (!res.ok) {
      discardBody(res);
      return null;
    }
    // TfL stamps each answer with the time it gave it, and the stored copy
    // keeps that stamp.
    const answeredAtMs = Date.parse(res.headers.get("date") ?? "");
    return { answeredAtMs, statuses: lineStatusesFromBody(await res.json()) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

let directRead: Promise<RawLineStatus[] | null> | null = null;
let directReadFailedAtMs = Number.NEGATIVE_INFINITY;

// One TfL request for all the readers that wait at the same time.
function readDirect(): Promise<RawLineStatus[] | null> {
  if (Date.now() - directReadFailedAtMs < DIRECT_READ_RETRY_MS) return Promise.resolve(null);
  directRead ??= readStatus({ cache: "no-store" })
    .then((answer) => {
      if (!answer?.statuses) directReadFailedAtMs = Date.now();
      return answer?.statuses ?? null;
    })
    .finally(() => {
      directRead = null;
    });
  return directRead;
}

/**
 * TfL Line Status for the night modes. Never throws.
 *
 * The answer is stored and refreshed every five minutes. When the stored answer
 * is older than STATUS_MAX_AGE_MS (a quiet period, or TfL failing), this reads
 * TfL once directly and returns that answer. It returns null only when TfL
 * could not be read: no stored answer and a failed read, a stored answer that
 * is too old and a failed direct read, or an answer with no readable time
 * stamp. Null means "not known", never "no disruption".
 */
export async function fetchLineStatuses(signal?: AbortSignal): Promise<RawLineStatus[] | null> {
  // Next data cache: shared across requests, refreshed every 5 min.
  const stored = await readStatus({ next: { revalidate: DISRUPTION_REVALIDATE_SECONDS }, signal });
  if (!stored || signal?.aborted) return null;
  if (!Number.isFinite(stored.answeredAtMs)) {
    log("warn", "tfl_status.no_time_stamp");
    return null;
  }
  if (Date.now() - stored.answeredAtMs <= STATUS_MAX_AGE_MS) return stored.statuses;
  return readDirect();
}
