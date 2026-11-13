// Session replay for the map flow only. lib/posthogClient.ts starts a
// recording on a map surface for a sampled session and stops it on any other
// surface or when consent is withdrawn. This leaf owns what a recording may
// hold:
//
//   - every input and every text node is masked, and images, video and frames
//     are blocked, so no pub-goer's name, handle, photo or message is recorded;
//   - attributes that can carry text or links are blanked;
//   - a replay URL keeps only the coarse map surface, and any other URL is
//     dropped;
//   - before_send keeps only rrweb DOM frames (full snapshot, incremental and
//     meta). Console, network and custom frames are dropped.
//
// docs/analytics/POSTHOG_SAMPLING.md states the sample rate and its volume.

import type { CaptureResult, SessionRecordingOptions } from "posthog-js";

import { isAnonymousAnalyticsId } from "@/lib/analyticsIdentity";
import { analyticsPageviewSurfaceFromPath, analyticsUrlWithoutQuery } from "@/lib/analyticsPath";

const MAP_REPLAY_SURFACES: ReadonlySet<string> = new Set(["/map", "/map/[city]"]);
/** One map session in ten. See docs/analytics/POSTHOG_SAMPLING.md. */
const MAP_REPLAY_SAMPLE_RATE = 0.1;

const POSTHOG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RRWEB_FULL_SNAPSHOT = 2;
const RRWEB_INCREMENTAL_SNAPSHOT = 3;
const RRWEB_META = 4;
const REPLAY_FRAME_TYPES = new Set([RRWEB_FULL_SNAPSHOT, RRWEB_INCREMENTAL_SNAPSHOT, RRWEB_META]);
const MAX_VIEWPORT_PX = 10_000;

// Layout and state only. Every other attribute (href, src, alt, title,
// aria-label, placeholder, value, data-*) is blanked.
const LAYOUT_ATTRIBUTES = new Set([
  "class", "style", "id", "role", "type", "dir", "lang", "hidden", "disabled", "tabindex",
  "width", "height", "viewbox", "d", "fill", "stroke", "stroke-width", "x", "y", "cx", "cy", "r",
  "points", "transform", "aria-hidden", "aria-expanded", "aria-selected", "aria-pressed",
  "aria-checked", "aria-current", "data-state", "data-theme",
]);

export function isMapReplaySurface(surface: string | null): boolean {
  return surface !== null && MAP_REPLAY_SURFACES.has(surface);
}

/** The same session always gets the same answer, so one session is one recording. */
export function mapReplaySampled(sessionId: unknown, rate = MAP_REPLAY_SAMPLE_RATE): boolean {
  if (typeof sessionId !== "string" || !POSTHOG_UUID.test(sessionId)) return false;
  return Number.parseInt(sessionId.slice(-8), 16) / 0x1_0000_0000 < rate;
}

/** A replay URL as its coarse map surface, or null for any other page. */
function mapReplayUrl(value: unknown): string | null {
  const url = analyticsUrlWithoutQuery(value);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const surface = analyticsPageviewSurfaceFromPath(parsed.pathname);
    return isMapReplaySurface(surface) ? `${parsed.origin}${surface}` : null;
  } catch {
    return null;
  }
}

function replayAttribute(name: string, value: string): string {
  return LAYOUT_ATTRIBUTES.has(name.toLowerCase()) ? value : "";
}

export const mapReplayOptions = {
  maskAllInputs: true,
  maskTextSelector: "*",
  blockSelector: "img, picture, video, audio, iframe, canvas",
  maskAttributeFn: replayAttribute,
  maskCapturedNetworkRequestFn: (request) => {
    const name = mapReplayUrl(request.name);
    return name ? { ...request, name } : null;
  },
  recordHeaders: false,
  recordBody: false,
  captureJsonLd: false,
} satisfies SessionRecordingOptions;

function viewport(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_VIEWPORT_PX
    ? Math.round(value)
    : null;
}

/**
 * Rebuild one `$snapshot` batch: rrweb DOM frames, meta frames with the
 * coarse map URL, and the ids replay ingestion needs. A batch that names a
 * page off the map is dropped whole.
 */
export function sanitizeMapReplaySnapshot(event: CaptureResult): CaptureResult | null {
  const properties = event.properties;
  const { distinct_id: distinctId, $session_id: sessionId, $window_id: windowId } = properties;
  if (!isAnonymousAnalyticsId(distinctId)) return null;
  if (typeof sessionId !== "string" || !POSTHOG_UUID.test(sessionId)) return null;
  if (typeof windowId !== "string" || !POSTHOG_UUID.test(windowId)) return null;
  if (!Array.isArray(properties.$snapshot_data)) return null;

  const frames: Array<{ type: number; timestamp: number; data: unknown; cv?: "2024-10" }> = [];
  for (const raw of properties.$snapshot_data as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const { type, timestamp, data, cv } = raw as { type?: unknown; timestamp?: unknown; data?: unknown; cv?: unknown };
    if (typeof type !== "number" || !REPLAY_FRAME_TYPES.has(type)) continue;
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) continue;
    if (type !== RRWEB_META) {
      frames.push({ type, timestamp, data, ...(cv === "2024-10" ? { cv } : {}) });
      continue;
    }
    const meta = data && typeof data === "object" ? data as Record<string, unknown> : {};
    const href = mapReplayUrl(meta.href);
    if (!href) return null;
    const width = viewport(meta.width);
    const height = viewport(meta.height);
    frames.push({
      type,
      timestamp,
      data: { href, ...(width !== null ? { width } : {}), ...(height !== null ? { height } : {}) },
    });
  }
  if (frames.length === 0) return null;

  const kept: CaptureResult["properties"] = {
    distinct_id: distinctId,
    $session_id: sessionId,
    $window_id: windowId,
    $snapshot_data: frames,
  };
  for (const name of ["token", "$lib", "$lib_version", "$lib_custom_api_host"] as const) {
    if (typeof properties[name] === "string") kept[name] = properties[name];
  }
  const bytes = properties.$snapshot_bytes;
  if (typeof bytes === "number" && Number.isFinite(bytes) && bytes >= 0) kept.$snapshot_bytes = bytes;
  return {
    uuid: event.uuid,
    event: "$snapshot",
    ...(event.timestamp ? { timestamp: event.timestamp } : {}),
    properties: kept,
  };
}
