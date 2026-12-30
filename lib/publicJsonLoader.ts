// A transport failure is distinct from an explicit HTTP refusal. Only the
// former can fall back to a previously displayed historical observation.

import { discardBody } from "@/lib/responseBody";

export const NO_CONNECTION = Symbol("No response");

export async function fetchPublicJson(path: string): Promise<unknown> {
  if (typeof window === "undefined") return null;
  let body: string;
  try {
    const res = await fetch(path, { headers: { accept: "application/json" } });
    if (!res.ok) {
      discardBody(res);
      return null;
    }
    // A connection can fail after headers arrive, while the body is in flight.
    body = await res.text();
  } catch {
    return NO_CONNECTION;
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}
