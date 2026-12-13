// The captain's one live service notice, set as JSON in a public build-time
// env value. A bad value shows nothing, so a typo never breaks the app.
// A policy leaf: the parse is pure and the env read happens at call time.

import { parseCityId, type CityId } from "@/lib/cities";

export const SERVICE_NOTICE_MAX_TEXT = 140;

type ServiceNoticeTone = "info" | "warning";

type ServiceNotice = {
  id: string;
  text: string;
  tone: ServiceNoticeTone;
  until: string;
  city?: CityId;
};

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function parseServiceNotice(raw: string | null | undefined, now: Date): ServiceNotice | null {
  if (!raw?.trim()) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;

  const id = nonEmptyString(record.id);
  const text = nonEmptyString(record.text);
  const until = nonEmptyString(record.until);
  const tone = record.tone;
  if (!id || !text || !until) return null;
  if (text.length > SERVICE_NOTICE_MAX_TEXT) return null;
  if (tone !== "info" && tone !== "warning") return null;
  const untilMs = Date.parse(until);
  if (!Number.isFinite(untilMs) || untilMs <= now.getTime()) return null;

  if (record.city === undefined) return { id, text, tone, until };
  const city = typeof record.city === "string" ? parseCityId(record.city) : null;
  if (!city) return null;
  return { id, text, tone, until, city };
}

/** The live notice for this city, or null. A notice with no city shows in every city. */
export function readServiceNotice(
  cityId: CityId,
  now: Date = new Date(),
  raw: string | undefined = process.env.NEXT_PUBLIC_PUBMAX_SERVICE_NOTICE,
): ServiceNotice | null {
  const notice = parseServiceNotice(raw, now);
  if (!notice) return null;
  if (notice.city && notice.city !== cityId) return null;
  return notice;
}
