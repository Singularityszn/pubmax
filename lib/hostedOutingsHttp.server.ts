import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { isCrossSiteRequest } from "@/lib/crossSiteRequest";
import { createOutings } from "@/lib/hostedOutings.server";
import { canRunHostedOutings } from "@/lib/hostedAvailability.server";
import { callerUserId } from "@/lib/authServer";
import { accountOuting, accountCalendar } from "@/lib/accountOutings.server";
import { isLimited } from "@/lib/pintDrops";
import { clientIp, hashIp, isSupabaseConfigured } from "@/lib/supabase";

const outings = createOutings(Date.now);
const sessions = new Map<string, { actor: string; expires: number }>();
const requestSchema = z.discriminatedUnion("kind", [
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

async function cleanPhoto(input: unknown) {
  const parsed = z.strictObject({ type: z.literal("photo"), image: z.string(), share: z.boolean() }).safeParse(input);
  if (!parsed.success) return null;
  const parts = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(parsed.data.image);
  if (!parts) return null;
  const { prepareUploadedImage } = await import("@/lib/uploadedImage.server");
  const file = new File([Buffer.from(parts[2]!, "base64")], "album", { type: parts[1] });
  const image = await prepareUploadedImage(file, {
    outputWidth: 640, outputHeight: 640, fit: "inside", jpegQuality: 75, noun: "Photo",
    fail: (_, message) => new Error(message),
  });
  return { type: "photo", jpeg: "data:image/jpeg;base64," + image.bytes.toString("base64"), share: parsed.data.share };
}

async function signedInRequest(request: Request, input: HostedInput) {
  const user = await callerUserId(request);
  if (!user && !(input.kind === "home" && input.club)) {
    return publicApiError("Sign in to open this event.", "UNAUTHENTICATED", 401);
  }
  const answer = await accountOuting(user, input);
  if (!answer) return input.kind === "create" ? invalid() : unavailable();
  if ("stale" in answer) {
    return publicApiError("The guest list changed. Refresh before trying again.", "CONFLICT", 409);
  }
  return jsonNoStore(answer);
}

export async function hostedRequest(request: Request) {
  if (!canRunHostedOutings()) return unavailable();
  if (isCrossSiteRequest(request) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return publicApiError("Request origin is not allowed.", "FORBIDDEN", 403);
  }
  try {
    const key = "hosted-night:" + hashIp(clientIp(request));
    const account = isSupabaseConfigured();
    if (await isLimited(key, key, 120, 60_000, { failClosed: account })) {
      return publicApiError("Too many requests.", "RATE_LIMITED", 429);
    }
    const parsed = requestSchema.safeParse(await boundedJson(request, account ? 16_384 : 3_000_000));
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
    if (input.kind === "event" && input.action.type === "activity") {
      const value = input.action.input;
      if (typeof value === "object" && value && "type" in value && value.type === "photo") {
        const ready = await cleanPhoto(value).catch(() => null);
        if (!ready) return publicApiError("Choose a smaller JPEG, PNG or WebP photo.", "INVALID_IMAGE", 400);
        input.action.input = ready;
      }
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
