import { isIP } from "node:net";
import { resolveClientIp } from "@/lib/clientIpTrust";
import { ingestRateLimited } from "@/lib/ingestRateLimit";
import { posthogDropsUserAgent, posthogUserAgent, posthogVisitorHeaders } from "@/lib/posthogVisitor.server";
import { hashIp } from "@/lib/rateLimitHash";

const POSTHOG_EU_INGEST_ORIGIN = "https://eu.i.posthog.com";
const POSTHOG_EU_ASSET_ORIGIN = "https://eu-assets.i.posthog.com";
const MAX_REQUEST_BYTES = 1024 * 1024;
// Per-instance in-memory budget, keyed on the hashed address. This proxy was
// unauthenticated and unlimited: a capture request through here lands in the
// billed EU project, and nothing but the origin pin stood between a scripted
// loop and 1 MB a request. An asset
// GET whose path starts `static` or `array` goes to the eu-assets CDN instead
// and bills no event, and it still spends the same budget, because the budget
// is spent before the path is resolved: a flood must be walled before it is
// read, not sorted first. The browser config this proxy serves
// (`lib/posthogClient.ts`) turns off autocapture, automatic pageviews, heatmaps
// and dead clicks, and disables session replay. It sends explicit pageviews
// and final page exits through the closed browser filter. It leaves
// `capture_exceptions` and `capture_performance` on, so a device also sends
// `$exception` on an uncaught error and `$web_vitals` on a page load without
// the product asking. Batching is on, so one flush carries every event queued
// since the last, but a component throwing in a render loop still flushes
// request after request, which is exactly the flood the budget is here to
// wall. 240 leaves a table of phones
// sharing one carrier address room for their captures and their cold-load
// asset fetches, and walls a loop. The budget lives in
// the leaf `lib/ingestRateLimit.ts`, which imports nothing, compares before it records
// so a refused address cannot grow its own window, and drops a key once every
// hit in it has expired so a flood of distinct addresses leaves no entry
// behind. The durable limiter (`isLimited`) is NOT used on purpose: this route
// must make no Supabase call at request time, and the durable limiter's
// degraded mode tightens to 3 a minute during a Supabase outage, which would
// wall the error telemetry that reports that outage. Not paid spend, so a
// per-instance budget that resets on a cold start is enough.
// `__tests__/posthogProxyRoute.test.ts` names the same number.
const RATE_LIMIT = 240;
const RATE_WINDOW_MS = 60_000;
const SAFE_REQUEST_CONTENT_TYPES = new Set([
  "application/json",
  "application/octet-stream",
  "application/x-www-form-urlencoded",
  "text/plain",
]);
const SAFE_RESPONSE_HEADERS = [
  "cache-control",
  "content-type",
  "etag",
  "last-modified",
] as const;

type Context = { params: Promise<{ path: string[] }> };

function ingestOrigin(): string {
  const configuredOrigin = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim();
  return configuredOrigin === POSTHOG_EU_INGEST_ORIGIN
    ? configuredOrigin
    : POSTHOG_EU_INGEST_ORIGIN;
}

function upstreamUrl(request: Request, path: string[]): URL | null {
  if (path.length === 0 || path.some((segment) => segment.length === 0)) return null;

  const origin = path[0] === "static" || path[0] === "array"
    ? POSTHOG_EU_ASSET_ORIGIN
    : ingestOrigin();
  const requestUrl = new URL(request.url);
  const trailingSlash = requestUrl.pathname.endsWith("/") ? "/" : "";
  const url = new URL(`${path.map(encodeURIComponent).join("/")}${trailingSlash}`, `${origin}/`);
  url.search = requestUrl.search;
  return url;
}

function upstreamRequestHeaders(request: Request): Headers | null {
  const headers = new Headers({ accept: "*/*" });
  const rawContentType = request.headers.get("content-type");
  if (!rawContentType) return headers;

  const contentType = rawContentType.split(";", 1)[0]?.trim().toLowerCase();
  if (!contentType || !SAFE_REQUEST_CONTENT_TYPES.has(contentType)) return null;
  headers.set("content-type", contentType);
  return headers;
}

function downstreamResponseHeaders(upstream: Response): Headers {
  const headers = new Headers();
  for (const name of SAFE_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  return headers;
}

async function boundedBody(request: Request): Promise<ArrayBuffer | null> {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const declaredBytes = Number(contentLength);
    if (!Number.isFinite(declaredBytes) || declaredBytes < 0 || declaredBytes > MAX_REQUEST_BYTES) {
      return null;
    }
  }
  if (!request.body) return new ArrayBuffer(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_REQUEST_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

function refusal(status: number): Response {
  return new Response(null, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function forward(request: Request, context: Context): Promise<Response> {
  if (request.headers.get("dnt") === "1") return refusal(204);
  const address = resolveClientIp((name) => request.headers.get(name));
  const limiterKey = `ingest:${hashIp(address)}`;
  if (ingestRateLimited(limiterKey, Date.now(), RATE_LIMIT, RATE_WINDOW_MS)) {
    return refusal(429);
  }

  const { path } = await context.params;
  const url = upstreamUrl(request, path);
  if (!url) return refusal(404);

  const headers = upstreamRequestHeaders(request);
  if (!headers) return refusal(415);
  if (url.origin === POSTHOG_EU_INGEST_ORIGIN) {
    if (!isIP(address) || posthogDropsUserAgent(request.headers.get("user-agent"))) return refusal(204);
    const visitor = posthogVisitorHeaders(address, posthogUserAgent(request.headers.get("user-agent")));
    for (const [key, value] of Object.entries(visitor)) headers.set(key, value);
  }

  let body: ArrayBuffer | undefined;
  if (request.method === "POST") {
    const bounded = await boundedBody(request);
    if (!bounded) return refusal(413);
    body = bounded;
  }

  try {
    const upstream = await fetch(url, {
      method: request.method,
      headers,
      ...(body ? { body } : {}),
      cache: "no-store",
      redirect: url.origin === POSTHOG_EU_INGEST_ORIGIN ? "error" : "follow",
      signal: AbortSignal.timeout(10_000),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: downstreamResponseHeaders(upstream),
    });
  } catch {
    return refusal(502);
  }
}

export async function GET(request: Request, context: Context): Promise<Response> {
  return forward(request, context);
}

export async function POST(request: Request, context: Context): Promise<Response> {
  return forward(request, context);
}
