// A transport failure is distinct from an explicit HTTP refusal. Only the
// former can fall back to a previously displayed historical observation.

import { discardBody } from "@/lib/responseBody";

export function hasPublicJsonRows(raw: unknown, field: string): boolean {
  return Array.isArray(raw)
    || (typeof raw === "object"
      && raw !== null
      && Array.isArray((raw as Record<string, unknown>)[field]));
}

export const NO_CONNECTION = Symbol("No response");

export async function fetchPublicJson(path: string): Promise<unknown> {
  if (typeof window === "undefined") return null;
  let res: Response;
  try {
    res = await fetch(path, { headers: { accept: "application/json" } });
  } catch {
    return NO_CONNECTION;
  }
  if (!res.ok) {
    discardBody(res);
    return null;
  }
  return res.json().catch(() => null);
}
