// GET /api/uk-base/[id] — cold resolve one `venue-uk-*` base pub by id.
//
// Shared /map?sel=venue-uk-* links need the full record (name, address, coords)
// before the viewport stream has that cell. The client tries a hint-scoped
// shard fetch first; this route is the fail-closed authority when there is no
// `at=` hint or the hint's cell does not carry the id. An id a refresh
// re-mapped answers with the same pub under its current id, and names the
// requested id as `formerId`. Never invents a pub: missing → 404, pack
// unavailable → 503.

import { NextResponse } from "next/server";

import { publicApiError } from "@/lib/apiError";

import { isLimited } from "@/lib/pintDrops";
import { lookupUkBasePub } from "@/lib/ukBaseIndex";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { clientIp, hashIp } from "@/lib/supabase";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: rawId } = await params;
  const ipHash = hashIp(clientIp(request));
  if (
    (await isLimited(`uk-base-detail:${ipHash}`, `uk-base-detail:${ipHash}`, 60, undefined, { read: true })) ||
    (await isLimited("uk-base-detail:global", "uk-base-detail:global", 600, undefined, { read: true }))
  ) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }
  // NOT decoded again. Next already URL-decodes an App Router dynamic param, so
  // a second decodeURIComponent threw `URIError: URI malformed` on a path
  // carrying `%25` (which arrives here as a literal `%`), escaping the
  // publicApiError envelope entirely and answering a bodyless 500 on a public
  // route - after the rate-limit budget was already spent. It also mangled any
  // legitimate id holding a literal `%`. The id is validated by shape below,
  // which is what turns a crafted param into the documented 400.
  const id = rawId;
  if (!isUkBaseId(id)) {
    return publicApiError("Not a UK base pub id.", "INVALID_REQUEST", 400);
  }
  const result = await lookupUkBasePub(id);
  if (result.status === "missing") {
    return publicApiError("Pub not found.", "NOT_FOUND", 404);
  }
  if (result.status === "unavailable") {
    return publicApiError("We couldn't load the pubs. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
  const { sourceAddress: _sourceAddress, ...pub } = result.pub;
  return NextResponse.json(
    pub.id === id ? { pub } : { pub, formerId: id },
    {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    },
  );
}
