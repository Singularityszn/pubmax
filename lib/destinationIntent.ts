import { safeLocalStorage } from "@/lib/safeStorage";

export type DestinationIntent =
  | { kind: "area"; slug: string; name: string; center: [number, number] }
  | { kind: "near-me"; name: string; center: [number, number] };

export const DESTINATION_LEGACY_AREA_KEY = "pubmax:map-chosen-area:v1";
export const DESTINATION_INTENT_KEY = "pubmax:destination-intent:v1";
export const DESTINATION_INTENT_EVENT = "pubmax:destination-intent";

export function parseDestinationIntent(value: unknown): DestinationIntent | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.kind !== "area" && row.kind !== "near-me") return null;
  if (typeof row.name !== "string" || !row.name.trim() || row.name.length > 120) return null;
  if (!Array.isArray(row.center) || row.center.length !== 2) return null;
  const [lng, lat] = row.center;
  if (typeof lng !== "number" || typeof lat !== "number" ||
      !Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
  const base = { name: row.name.trim(), center: [lng, lat] as [number, number] };
  if (row.kind === "near-me") return { kind: "near-me", ...base };
  if (typeof row.slug !== "string" || !/^[a-z0-9][a-z0-9:-]{0,119}$/.test(row.slug)) return null;
  return { kind: "area", slug: row.slug, ...base };
}

export function readDestinationIntent(storage: Storage | null = safeLocalStorage()): DestinationIntent | null {
  try {
    const value = parseDestinationIntent(JSON.parse(storage?.getItem(DESTINATION_INTENT_KEY) ?? "null"));
    return value?.kind === "area" ? value : null;
  } catch { return null; }
}

export function writeDestinationIntent(intent: DestinationIntent | null, storage: Storage | null = safeLocalStorage()): void {
  const value = parseDestinationIntent(intent);
  try {
    // A live GPS fix must never become a saved destination or a shareable URL.
    if (value?.kind === "area") storage?.setItem(DESTINATION_INTENT_KEY, JSON.stringify(value));
    else {
      storage?.removeItem(DESTINATION_INTENT_KEY);
      storage?.removeItem(DESTINATION_LEGACY_AREA_KEY);
    }
  } catch { /* The map still works when storage is blocked. */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DESTINATION_INTENT_EVENT));
}

export function destinationIntentFromSearch(
  search: string,
  resolveArea: (slug: string) => DestinationIntent | null,
): DestinationIntent | null {
  const slug = new URLSearchParams(search).get("to");
  if (!slug) return null;
  const value = parseDestinationIntent(resolveArea(slug));
  return value?.kind === "area" && value.slug === slug ? value : null;
}

export function destinationIntentSearch(search: string, intent: DestinationIntent | null): string {
  const params = new URLSearchParams(search);
  if (intent?.kind === "area") params.set("to", intent.slug);
  else params.delete("to");
  const query = params.toString();
  return query ? `?${query}` : "";
}
