import { z } from "zod";
import { authUnavailableError, publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { verifyCallerAuth } from "@/lib/authServer";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { isCrossSiteRequest } from "@/lib/crossSiteRequest";
import { listingOccurrenceSchema, listingRsvpStatusSchema } from "@/lib/listingRsvpSchema";
import { readListingNight } from "@/lib/listingNight.server";
import { canAnswerListing, readListingRsvps, setListingRsvp } from "@/lib/listingRsvpStore";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";

assertServerEnv();
export const runtime = "nodejs";
const occurrencesSchema = z.array(listingOccurrenceSchema).min(1).max(30);
const writeSchema = z.object({ occurrence: listingOccurrenceSchema, status: listingRsvpStatusSchema }).strict();

async function handle(request: Request, write: boolean): Promise<Response> {
  try {
    const key = `listing-rsvp:${hashIp(clientIp(request))}`;
    if (await isLimited(key, key, 120, 60_000, { read: !write })) return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429);
    const verification = await verifyCallerAuth(request);
    if (verification.status === "unavailable") return authUnavailableError();
    if (verification.status !== "verified") return publicApiError("Sign in to answer this listing.", "UNAUTHENTICATED", 401);
    const userId = verification.identity.id;
    if (write) {
      if (isCrossSiteRequest(request)) return publicApiError("Request origin is not allowed.", "FORBIDDEN", 403);
      const parsed = writeSchema.safeParse(await boundedJson(request, 8192));
      if (!parsed.success) return publicApiError("Choose a listing and an answer.", "INVALID_REQUEST", 400);
      const summary = await setListingRsvp(userId, parsed.data.occurrence, parsed.data.status);
      return summary ? jsonNoStore({ summary }) : publicApiError("This listing is no longer available.", "NOT_FOUND", 404);
    }
    const query = new URL(request.url).searchParams;
    if (query.has("night")) {
      const value = query.get("night") ?? "";
      if (value.length > 4096) return publicApiError("Choose one listing.", "INVALID_REQUEST", 400);
      const parsed = listingOccurrenceSchema.safeParse(JSON.parse(value));
      if (!parsed.success) return publicApiError("Choose one listing.", "INVALID_REQUEST", 400);
      if (!await canAnswerListing(parsed.data)) return publicApiError("This listing is no longer available.", "NOT_FOUND", 404);
      return jsonNoStore(await readListingNight(request, userId, parsed.data), { headers: { "Cache-Control": "private, no-store" } });
    }
    const raw = query.get("occurrences") ?? "";
    if (raw.length > 16000) return publicApiError("Too many listings.", "INVALID_REQUEST", 400);
    const parsed = occurrencesSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return publicApiError("Choose up to 30 listings.", "INVALID_REQUEST", 400);
    return jsonNoStore({ summaries: await readListingRsvps(userId, parsed.data) });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    if (error instanceof SyntaxError) return publicApiError("Malformed request.", "MALFORMED_REQUEST", 400);
    return publicApiError("Replies aren't working right now. Try again.", "SERVICE_UNAVAILABLE", 503, { retryable: true });
  }
}
export async function GET(request: Request): Promise<Response> { return handle(request, false); }
export async function PUT(request: Request): Promise<Response> { return handle(request, true); }
