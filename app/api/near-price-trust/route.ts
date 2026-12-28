import { publicPriceReadLimit } from "@/lib/publicPriceReadLimit";
import { NextResponse } from "next/server";

import { publicApiError } from "@/lib/apiError";
import { jsonCached } from "@/lib/apiResponses";
import {
  NEAR_PRICE_TRUST_COLLECTED_DATE,
  resolveNearPriceTrust,
  type NearPriceTrustItem,
  type NearPriceTrustResponse,
} from "@/lib/nearPriceTrust";
import { readLoggedPints } from "@/lib/loggedPints.server";
import { isVenueDetailId } from "@/lib/venueDetailArtifact.server";
import { lookupCanonicalVenue } from "@/lib/venueIndex";

const MAX_VENUE_IDS = 5;
const NO_STORE = "private, max-age=0, no-store";

function json(body: NearPriceTrustResponse, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": NO_STORE },
  });
}

function badRequest(): Response {
  return publicApiError(
    "Provide one to five valid Venue IDs.",
    "INVALID_REQUEST",
    400,
    { headers: { "Cache-Control": NO_STORE } },
  );
}

export async function GET(request: Request): Promise<Response> {
  const refusal = publicPriceReadLimit(request);
  if (refusal) return refusal;

  const params = new URL(request.url).searchParams;
  // Drinkers' prices change between deploys, so this answer is never held at the edge.
  if (params.has("logged")) {
    if (params.toString() !== "logged=1") return badRequest();
    const results = await readLoggedPints().catch(() => null);
    return json({ status: results ? "ready" : "degraded", collectedAt: NEAR_PRICE_TRUST_COLLECTED_DATE, results: results ?? [] });
  }
  const rawIds = params.getAll("venueId");
  if (rawIds.length === 0 || rawIds.length > MAX_VENUE_IDS) return badRequest();
  const ids = [...new Set(rawIds.map((id) => id.trim()))];
  if (ids.some((id) => !isVenueDetailId(id))) return badRequest();

  // The pin holds the price that the Near card shows, with its publisher and
  // day. No second record can fall behind it.
  const reads = await Promise.allSettled(ids.map((id) => lookupCanonicalVenue(id)));
  const results: NearPriceTrustItem[] = [];
  let degraded = false;
  for (const read of reads) {
    if (read.status === "rejected") {
      degraded = true;
      continue;
    }
    if (read.value.status === "unavailable") {
      degraded = true;
      continue;
    }
    if (read.value.status !== "found") continue;
    const evidence = resolveNearPriceTrust({ ...read.value.slimVenue, prices: [] });
    if (evidence) results.push(evidence);
  }
  if (degraded) return json({ status: "degraded", collectedAt: NEAR_PRICE_TRUST_COLLECTED_DATE, results });
  // A ready answer comes only from the bundled pins, so the edge may
  // hold it until the next deploy. A degraded one stays no-store.
  const ready: NearPriceTrustResponse = { status: "ready", collectedAt: NEAR_PRICE_TRUST_COLLECTED_DATE, results };
  return jsonCached(ready);
}
