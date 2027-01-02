// Opening-search contract: docs/rules/components-map-canvas-and-pins.md#opening-map-search.
// Keyless. Search indexes stay on the server so phones receive only results.

import { publicApiError } from "@/lib/apiError";
import {
  classifyMapSearchIntent,
  intentLooksLikeVenueSearch,
} from "@/lib/mapSearchIntent";
import { hotelById, hotelsBeside, searchHotels } from "@/lib/hotelSearch.server";
import { isLimited } from "@/lib/pintDrops";
import { clientIp, hashIp } from "@/lib/supabase";
import { recordMapSearchEvent } from "@/lib/mapSearchEvents.server";
import { searchOpeningMap } from "@/lib/mapOpeningSearch.server";
import { answerOpeningSearch, openingLinkedPub, type OpeningSearchAnswer } from "@/lib/openingSearchAnswer.server";
import { trimTypedSearch } from "@/lib/textSlug";
import { searchUkNationalPubs } from "@/lib/ukNationalPubSearch.server";

export const runtime = "nodejs";

const MAX_Q = 80;
const MAX_HOTELS = 6;
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;

const CACHE_CONTROL = "public, s-maxage=30, stale-while-revalidate=120";
// These answers come from files a deploy ships, and a deploy empties the edge cache.
const SHIPPED_DATA_CACHE_CONTROL = "public, s-maxage=86400";

function openingResponse({ partial, ...answer }: OpeningSearchAnswer): Response {
  return Response.json(answer, { headers: { "cache-control": partial ? "no-store" : SHIPPED_DATA_CACHE_CONTROL } });
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const raw = url.searchParams.get("q") ?? "";
    const typed = raw.trim().slice(0, MAX_Q);
    const q = trimTypedSearch(typed) || typed;
    const beerId = url.searchParams.get("beer");
    const linkedPub = url.searchParams.get("opening") === "1" ? url.searchParams.get("sel") : null;
    const hotelId = url.searchParams.get("hotel");
    if (!beerId && !linkedPub && !hotelId && typed.length < 2) {
      return publicApiError("Add a longer search.", "INVALID_REQUEST", 400);
    }

    const limiterKey = `map-search:${hashIp(clientIp(request))}`;
    if (await isLimited(limiterKey, limiterKey, RATE_LIMIT, RATE_WINDOW_MS, { read: true })) {
      return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, {
        retryable: true,
      });
    }

    if (hotelId) {
      const hotel = hotelById(hotelId);
      if (!hotel) return publicApiError("We do not know that hotel.", "NOT_FOUND", 404);
      return Response.json({ hotel }, { headers: { "cache-control": SHIPPED_DATA_CACHE_CONTROL } });
    }

    if (url.searchParams.get("hotels") === "1") {
      return Response.json(searchHotels(q, MAX_HOTELS), { headers: { "cache-control": SHIPPED_DATA_CACHE_CONTROL } });
    }

    if (beerId) {
      const cell = url.searchParams.get("pintCell");
      if (cell !== null) {
        const { localBeerPints } = await import("@/lib/localBeerPints.server");
        const result = await localBeerPints(beerId, cell);
        if (!result) return publicApiError("Choose a beer and area.", "INVALID_REQUEST", 400);
        return Response.json(result, { headers: { "cache-control": SHIPPED_DATA_CACHE_CONTROL } });
      }
      // The menus are large, so a name search never loads them.
      const { listedBeerPrices } = await import("@/lib/listedBeerPrices.server");
      const prices = await listedBeerPrices(beerId);
      if (!prices) return publicApiError("We do not know that beer.", "INVALID_REQUEST", 400);
      return Response.json({ prices }, { headers: { "cache-control": SHIPPED_DATA_CACHE_CONTROL } });
    }

    if (linkedPub) {
      return openingResponse(await openingLinkedPub(linkedPub));
    }

    if (url.searchParams.get("opening") === "1") {
      return openingResponse(url.searchParams.get("pints") === "1"
        ? { results: await searchOpeningMap(q) }
        : await answerOpeningSearch(q));
    }

    const intent = classifyMapSearchIntent(q);
    const wantPubs = intentLooksLikeVenueSearch(intent);
    const national = wantPubs
      ? searchUkNationalPubs(q, 8, undefined, true, "map")
      : { status: "ready" as const, hits: [] };

    void recordMapSearchEvent({
      intentPrimary: intent.primary,
      queryLength: intent.query.length,
      nationalHitCount: national.hits.length,
      nationalStatus: national.status,
    });

    const body = {
      intent: {
        primary: intent.primary,
        candidates: intent.candidates.slice(0, 6).map((row) => ({
          kind: row.kind,
          label: row.label,
          score: row.score,
        })),
      },
      nationalPubs: national.hits,
      nationalStatus: national.status,
      ...hotelsBeside(q, MAX_HOTELS),
    };

    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": CACHE_CONTROL,
      },
    });
  } catch (error) {
    console.error("[map-search]", error);
    return publicApiError("Search isn't working right now. Try again.", "SEARCH_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
}
