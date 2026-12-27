// Browser-only fetch for a public JSON asset the venue sheet pulls in on demand
// (price history). A server render never blocks on it, a non-2xx or a thrown
// fetch fails soft to null, and the body is drained either way so an unread
// stream never leaves the request open.

import { discardBody } from "@/lib/responseBody";

export function hasPublicJsonRows(raw: unknown, field: string): boolean {
  return Array.isArray(raw)
    || (typeof raw === "object"
      && raw !== null
      && Array.isArray((raw as Record<string, unknown>)[field]));
}

export async function fetchPublicJson(path: string): Promise<unknown | null> {
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch(path, { headers: { accept: "application/json" } });
    if (!res.ok) {
      discardBody(res);
      return null;
    }
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}
