import { reviewedBaseClub, restoreClub } from "@/lib/ukBaseClubs";
import { isIrelandBaseId, isUkBaseId, parseUkBaseEstimate, type UkBasePub } from "@/lib/ukBasePubs";
import { isUkBaseListedPint } from "@/lib/ukBaseListedPrice.mjs";
import { discardBody } from "@/lib/responseBody";

export type UkBaseRestoreFailure = "missing" | "unavailable";

/**
 * Parse `/api/uk-base/[id]` JSON. Pure so cold-restore tests do not need a
 * network. Rejects anything that is not a well-formed base pub for the
 * requested id, or for the id a refresh re-mapped it to (`formerId`).
 */
export function parseUkBaseRestoreResponse(
  value: unknown,
  expectedId: string,
): UkBasePub | null {
  if (typeof value !== "object" || value === null) return null;
  const { pub, formerId } = value as { pub?: unknown; formerId?: unknown };
  if (typeof pub !== "object" || pub === null) return null;
  const row = pub as Record<string, unknown>;
  const answersExpected = row.id === expectedId || formerId === expectedId;
  if (typeof row.id !== "string" || !answersExpected || !isUkBaseId(row.id)) {
    return null;
  }
  if (typeof row.name !== "string" || row.name.length === 0) return null;
  if (typeof row.lat !== "number" || !Number.isFinite(row.lat)) return null;
  if (typeof row.lng !== "number" || !Number.isFinite(row.lng)) return null;
  if (row.kind === "club" || reviewedBaseClub(row.id) || reviewedBaseClub(expectedId)) {
    return row.id === expectedId ? restoreClub(row) : null;
  }
  const estimate = parseUkBaseEstimate(row.estimate);
  return {
    id: row.id,
    name: row.name,
    ...(row.unnamed === true ? { unnamed: true as const } : {}),
    address: typeof row.address === "string" ? row.address : "",
    lat: row.lat,
    lng: row.lng,
    curatedVenueId:
      typeof row.curatedVenueId === "string" ? row.curatedVenueId : "",
    // The route answers what OSM states. Anything else reads as a pub, the
    // kind this layer held before bars joined it.
    kind: row.kind === "bar" ? "bar" : "pub",
    ...(isIrelandBaseId(row.id) ? { currency: "EUR" as const } : {}),
    ...(isUkBaseListedPint(row.listedPint) ? { listedPint: row.listedPint } : {}),
    ...(estimate ? { estimate } : {}),
  };
}

export async function fetchUkBasePubById(id: string, signal?: AbortSignal): Promise<{
  pub: UkBasePub | null;
  failure: UkBaseRestoreFailure | null;
}> {
  try {
    const response = await fetch(`/api/uk-base/${encodeURIComponent(id)}`, { signal });
    if (response.status === 404) {
      discardBody(response);
      return { pub: null, failure: "missing" };
    }
    if (response.status === 503) {
      discardBody(response);
      return { pub: null, failure: "unavailable" };
    }
    if (!response.ok) {
      discardBody(response);
      return { pub: null, failure: "unavailable" };
    }
    const pub = parseUkBaseRestoreResponse(await response.json(), id);
    return pub
      ? { pub, failure: null }
      : { pub: null, failure: "unavailable" };
  } catch {
    return { pub: null, failure: "unavailable" };
  }
}
