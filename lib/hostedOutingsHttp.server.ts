import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { cleanOutingPhoto, photoRequest } from "@/lib/outingPhotos.server";
import { boundedBody, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { createOutings } from "@/lib/hostedOutings.server";
import { canRunHostedOutings } from "@/lib/hostedAvailability.server";
import { callerUserId } from "@/lib/authServer";
import { accountOuting, accountCalendar } from "@/lib/accountOutings.server";
import { audienceRequest, audienceSchema } from "@/lib/organiserAudience.server";
import { isSupabaseConfigured } from "@/lib/supabase";

const outings = createOutings(Date.now);
const sessions = new Map<string, { actor: string; expires: number }>();
const requestSchema = z.discriminatedUnion("kind", [
  audienceSchema,
  z.strictObject({ kind: z.literal("home"), club: z.string().max(80).optional() }),
  z.strictObject({ kind: z.literal("subscription"), club: z.uuid(), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal("publisher"), club: z.uuid(), id: z.string().max(80), member: z.uuid() }),
  z.strictObject({ kind: z.literal("publish"), club: z.uuid(), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal("revokePublisher"), club: z.uuid(), publisher: z.uuid() }),
  z.strictObject({ kind: z.literal("registration"), id: z.string().max(80), key: z.uuid(), action: z.unknown() }),
  z.strictObject({ kind: z.literal("create"), nonce: z.uuid(), fields: z.unknown() }),
  z.strictObject({ kind: z.literal("event"), id: z.string().max(80), invitation: z.string().max(80), action: z.record(z.string(), z.unknown()) }),
]);
export type HostedInput = z.infer<typeof requestSchema>;
const unavailable = () => publicApiError("This invitation is unavailable. Ask the host for a new link.", "NOT_FOUND", 404);
const invalid = () => publicApiError("Check the details and try again.", "INVALID_REQUEST", 400);

export async function publicHostFeed(club: string, subscription: string | null) {
  if (!canRunHostedOutings()) return unavailable();
  const calendar = isSupabaseConfigured()
    ? await accountCalendar(club, subscription).catch(() => null)
    : outings.calendar(club, subscription);
  return calendar ? new Response(calendar, {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  }) : unavailable();
}

const invalidImage = () => publicApiError("Choose a smaller JPEG, PNG or WebP photo.", "INVALID_IMAGE", 400);

async function signedInRequest(request: Request, input: HostedInput) {
  const user = await callerUserId(request);
  if (!user && !(input.kind === "home" && input.club)) {
    return publicApiError("Sign in to open this event.", "UNAUTHENTICATED", 401);
  }
  if (input.kind === "audience" && user) return audienceRequest(user, input);
  const answer = await accountOuting(user, input);
  if (!answer) return input.kind === "create" ? invalid() : unavailable();
  if ("invalidImage" in answer) return invalidImage();
  if ("limited" in answer) return publicApiError("Too many photos. Try again later.", "RATE_LIMITED", 429);
  if ("stale" in answer) {
    return publicApiError("The guest list changed. Refresh before trying again.", "CONFLICT", 409);
  }
  return jsonNoStore(answer);
}

export async function hostedRequest(request: Request) {
  try {
    const account = isSupabaseConfigured();
    const body = await boundedBody(request, 3_000_000);
    const parsed = requestSchema.safeParse(JSON.parse(new TextDecoder().decode(body)));
    if (account && body.byteLength > 16_384 &&
        (!parsed.success || parsed.data.kind !== "event" || !photoRequest(parsed.data.action))) {
      throw new RequestBodyTooLargeError();
    }
    if (!parsed.success) return invalid();
    const input = parsed.data;
    if (account) return await signedInRequest(request, input);
    const now = Date.now();
    for (const [id, account] of sessions) if (account.expires <= now) sessions.delete(id);
    const cookie = request.headers.get("cookie")?.match(/(?:^|;\s*)pubmax_outing=([\da-f-]{36})(?:;|$)/)?.[1] ?? "";
    const known = sessions.get(cookie);
    if (!known && sessions.size >= 2000) return publicApiError("Try later.", "RATE_LIMITED", 429);
    const token = known ? cookie : randomUUID();
    const session = known ?? { actor: randomUUID(), expires: now + 86400000 };
    const { actor } = session;
    if (input.kind === "event" && photoRequest(input.action)) {
      const ready = await cleanOutingPhoto(input.action.input).catch(() => null);
      if (!ready) return invalidImage();
      input.action.input = ready.input;
    }
    const answer = respond(actor, input);
    if (!answer) {
      if (input.kind === "create") return publicApiError("Choose a future London time. Table requests need at least six places.", "INVALID_REQUEST", 400);
      if (input.kind === "event" && input.action.type !== "read") {
        return publicApiError("That action is unavailable. Refresh to check the latest details.", "CONFLICT", 409);
      }
      return unavailable();
    }
    sessions.set(token, session);
    const response = jsonNoStore(answer);
    if (!known) response.headers.set("set-cookie", "pubmax_outing=" + token + "; HttpOnly; SameSite=Lax; Path=/api/vibes/nights");
    return response;
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Choose a smaller file.", "PAYLOAD_TOO_LARGE", 413);
    if (error instanceof SyntaxError) return invalid();
    return publicApiError("Could not load this night. Try again.", "SERVICE_UNAVAILABLE", 503, { retryable: true });
  }
}

function respond(actor: string, input: z.infer<typeof requestSchema>) {
  switch (input.kind) {
    case "audience":
    case "publisher":
    case "publish":
    case "revokePublisher": return null;
    case "home": return outings.home(actor, input.club);
    case "subscription": return outings.subscribe(actor, input.club, input.enabled);
    case "create": return outings.create(actor, input.fields, input.nonce);
    case "event": return outings.run(actor, input.id, input.invitation, input.action);
    case "registration": return outings.registration(actor, input.id, input.key, input.action);
  }
}
