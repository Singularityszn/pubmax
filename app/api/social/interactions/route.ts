import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { boundedJson } from "@/lib/boundedRequest.server";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { listOwnSocialRelationships } from "@/lib/socialRelationshipList.server";
import {
  SocialInteractionStoreError,
  socialInteractionStore,
} from "@/lib/socialInteractionStore";
import { normalizeHandle } from "@/lib/handleNormalize";
import { asRecord } from "@/lib/isRecord";
import { profileStore } from "@/lib/profileStore";
import {
  SOCIAL_REPORT_KINDS,
  SOCIAL_REPORT_REASONS,
  URGENT_SOCIAL_REPORT_REASONS,
  validIdempotencyKey,
  type SocialReportKind,
  type SocialReportReason,
} from "@/lib/socialInteractions";
import { hashActor } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WRITE_LIMIT = 30;
const WRITE_WINDOW_MS = 60_000;

type Actor = Extract<Awaited<ReturnType<typeof requireVerifiedSocialActor>>, { ok: true }>["actor"];

function privateJson(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "private, no-store");
  return Response.json(body, { ...init, headers });
}

function accessError(access: Exclude<Awaited<ReturnType<typeof requireVerifiedSocialActor>>, { ok: true }>): Response {
  return publicApiError(access.error, access.code, access.status, { retryable: access.retryable === true, headers: { "Cache-Control": "private, no-store" } });
}

function allowedKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}

function id(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

function page(url: URL): { cursor: string | null; limit: number } | null {
  const cursor = url.searchParams.get("cursor");
  const raw = url.searchParams.get("limit");
  const limit = raw === null ? 20 : Number(raw);
  return Number.isInteger(limit) && limit >= 1 && limit <= 50
    ? { cursor, limit }
    : null;
}

/**
 * The account a block or mute is about, named by profile id or by handle. A
 * profile page knows the handle, so the handle is resolved here rather than
 * handing the browser a profile id it would only send back.
 */
async function targetProfileId(input: Record<string, unknown>): Promise<string> {
  if ("targetProfileId" in input) {
    const target = id(input.targetProfileId);
    if (target) return target;
  } else if (typeof input.targetHandle === "string") {
    const handle = normalizeHandle(input.targetHandle);
    const profile = handle ? await profileStore().getByHandle(handle) : null;
    if (profile) return profile.id;
    throw new SocialInteractionStoreError("NOT_FOUND", "Account not found.");
  }
  throw new SocialInteractionStoreError("INVALID_INTERACTION", "Choose an account.");
}

/**
 * A report names one thing: a post, comment or quote by id, or a person by
 * handle. "Report this person" (launch plan P0 item 6) is on a profile and the
 * crew page, which know a handle, so the handle is resolved here, as block and
 * mute do. Anything else is not a report.
 */
async function reportInput(
  input: Record<string, unknown>,
): Promise<{ kind: SocialReportKind; id: string; reason: SocialReportReason }> {
  const kind = SOCIAL_REPORT_KINDS.find((candidate) => candidate === input.kind);
  const reason = SOCIAL_REPORT_REASONS.find((candidate) => candidate === input.reason);
  if (reason && kind === "profile" && allowedKeys(input, ["action", "kind", "targetHandle", "reason"])) {
    return { kind: "profile", id: await targetProfileId(input), reason };
  }
  const targetId = id(input.id);
  if (
    reason &&
    targetId &&
    kind && kind !== "profile" &&
    allowedKeys(input, ["action", "kind", "id", "reason"])
  ) {
    return { kind, id: targetId, reason };
  }
  throw new SocialInteractionStoreError("INVALID_INTERACTION", "Report details are not valid.");
}

function isTargetChange(input: Record<string, unknown>, action: "block" | "mute"): boolean {
  if (input.action !== action) return false;
  const keys = Object.keys(input).sort().join(",");
  return keys === "action,targetProfileId" || keys === "action,targetHandle";
}

function isPrivateControl(input: Record<string, unknown> | null): boolean {
  return input !== null && (isTargetChange(input, "block") || isTargetChange(input, "mute"));
}

async function verified(request: Request): Promise<{ actor: Actor } | { response: Response }> {
  const access = await requireVerifiedSocialActor(request);
  return access.ok ? { actor: access.actor } : { response: accessError(access) };
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    return asRecord(await boundedJson(request));
  } catch {
    return null;
  }
}

function isUrgentReport(input: Record<string, unknown>): boolean {
  return input.action === "report" && URGENT_SOCIAL_REPORT_REASONS.includes(input.reason as SocialReportReason);
}

function bypassesSocialFreeze(action: unknown): boolean {
  return action === "remove_comment" || action === "report" || action === "moderate" || action === "report_resolution";
}

async function writeActor(
  request: Request,
  options: {
  bypassFreeze?: boolean;
  bypassRateLimit?: boolean;
} = {}): Promise<{ actor: Actor } | { response: Response }> {
  if (!options.bypassFreeze) {
    const frozen = socialFreezeResponse();
    if (frozen) return { response: frozen };
  }
  const access = await verified(request);
  if ("response" in access) return access;
  const key = `social-interaction:${hashActor(access.actor.profileId)}`;
  if (!options.bypassRateLimit && await isLimited(key, key, WRITE_LIMIT, WRITE_WINDOW_MS)) {
    return {
      response: publicApiError("Too many Social changes. Slow down.", "RATE_LIMITED", 429, { retryable: true, headers: { "Cache-Control": "private, no-store" } }),
    };
  }
  return access;
}

function storeError(error: unknown): Response {
  if (error instanceof SocialInteractionStoreError) {
    const status = error.code === "INVALID_INTERACTION" || error.code === "INVALID_CURSOR"
      ? 400
      : error.code === "IDEMPOTENCY_CONFLICT" || error.code === "EDIT_CONFLICT"
        ? 409
        : error.code === "COMMENTS_NOT_ALLOWED" || error.code === "FORBIDDEN" || error.code === "STAFF_REQUIRED"
          ? 403
          : 404;
    return publicApiError(error.message, error.code, status, { headers: { "Cache-Control": "private, no-store" } });
  }
  return publicApiError("Social interactions are unavailable right now.", "SOCIAL_INTERACTION_UNAVAILABLE", 503, { retryable: true, headers: { "Cache-Control": "private, no-store" } });
}

async function latestComment(actor: Parameters<ReturnType<typeof socialInteractionStore>["listComments"]>[0], postId: string) {
  const { items } = await socialInteractionStore().listComments(actor, postId, { limit: 1 });
  const [comment] = await dropWithdrawnAuthors(items, item => item.author.handle);
  if (!comment || comment.postId !== postId || comment.parentId || comment.moderationState !== "approved") return null;
  return { handle: comment.author.handle, body: comment.body };
}

export async function GET(request: Request): Promise<Response> {
  const access = await verified(request);
  if ("response" in access) return access.response;
  const url = new URL(request.url);
  const paging = page(url);
  if (!paging) return publicApiError("That page is not valid.", "INVALID_PAGE", 400, { headers: { "Cache-Control": "private, no-store" } });
  const view = url.searchParams.get("view");
  const postId = id(url.searchParams.get("postId"));
  try {
    switch (view) {
      case "summary": {
        if (!postId) return publicApiError("Choose a post.", "INVALID_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
        const [summary, preview] = await Promise.all([
          socialInteractionStore().summary(access.actor, postId),
          url.searchParams.get("preview") === "1" ? latestComment(access.actor, postId).catch(() => null) : undefined,
        ]);
        return privateJson({ summary, preview });
      }
      case "comments": {
        if (!postId) return publicApiError("Choose a post.", "INVALID_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
        const rawParentId = url.searchParams.get("parentId");
        const parentId = id(rawParentId);
        if (rawParentId !== null && !parentId) {
          return publicApiError("Choose a comment.", "INVALID_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
        }
        const comments = await socialInteractionStore().listComments(access.actor, postId, parentId ? { ...paging, parentId } : paging);
        return privateJson({
          ...comments,
          items: await dropWithdrawnAuthors(comments.items, (comment) => comment.author.handle),
        });
      }
      case "cheers":
        return postId
          ? privateJson(await socialInteractionStore().listCheers(access.actor, postId, paging))
          : publicApiError("Choose a post.", "INVALID_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
      case "saves":
        return privateJson(await socialInteractionStore().listSaved(access.actor, paging));
      case "derivatives":
        return privateJson(await socialInteractionStore().listDerivatives(access.actor, paging));
      case "notifications":
        return privateJson(await socialInteractionStore().notifications(access.actor, paging));
      case "feature_history":
        return postId
          ? privateJson(await socialInteractionStore().featureHistory(access.actor, postId, paging))
          : publicApiError("Choose a feature request.", "INVALID_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
      case "feature_queue":
        return privateJson(await socialInteractionStore().featureQueue(access.actor, paging));
      case "report_queue":
        return privateJson(await socialInteractionStore().reportQueue(access.actor, paging));
      case "relationship": {
        const target = await targetProfileId({ targetHandle: url.searchParams.get("handle") });
        if (target === access.actor.profileId) {
          return publicApiError("That's your own account.", "INVALID_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
        }
        return privateJson({ relationship: await socialInteractionStore().relationship(access.actor, target) });
      }
      case "relationships":
        // The caller's OWN mute and block list, read from the verified actor
        // alone: no handle or profile id in the request can name another list.
        return privateJson({ relationships: await listOwnSocialRelationships(access.actor.profileId) });
      default:
        return publicApiError("Choose an interaction view.", "INVALID_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
    }
  } catch (error) {
    return storeError(error);
  }
}

export async function PUT(request: Request): Promise<Response> {
  const input = await body(request);
  const access = await writeActor(request, { bypassFreeze: isPrivateControl(input) });
  if ("response" in access) return access.response;
  if (!input || typeof input.action !== "string") {
    return publicApiError("Request body is not valid.", "MALFORMED_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    if (input.action === "desired" && allowedKeys(input, ["action", "postId", "kind"])) {
      const postId = id(input.postId);
      if (!postId || !["cheer", "save", "repost"].includes(String(input.kind))) throw new SocialInteractionStoreError("INVALID_INTERACTION", "Interaction details are not valid.");
      await socialInteractionStore().setDesired(access.actor, postId, input.kind as "cheer" | "save" | "repost", true);
      return privateJson({ ok: true });
    }
    if (input.action === "comment_policy" && allowedKeys(input, ["action", "postId", "policy"])) {
      const postId = id(input.postId);
      if (!postId || !["open", "friends", "locked"].includes(String(input.policy))) throw new SocialInteractionStoreError("INVALID_INTERACTION", "Comment policy is not valid.");
      await socialInteractionStore().setCommentPolicy(access.actor, postId, input.policy as "open" | "friends" | "locked");
      return privateJson({ ok: true });
    }
    if (isTargetChange(input, "block")) {
      await socialInteractionStore().setBlock(access.actor, await targetProfileId(input), true);
      return privateJson({ ok: true });
    }
    if (isTargetChange(input, "mute")) {
      await socialInteractionStore().setMute(access.actor, await targetProfileId(input), true);
      return privateJson({ ok: true });
    }
    return publicApiError("Interaction details are not valid.", "INVALID_INTERACTION", 400, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return storeError(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const input = await body(request);
  const access = await writeActor(request, { bypassFreeze: isPrivateControl(input) });
  if ("response" in access) return access.response;
  if (!input || typeof input.action !== "string") return publicApiError("Request body is not valid.", "MALFORMED_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
  try {
    if (input.action === "desired" && allowedKeys(input, ["action", "postId", "kind"])) {
      const postId = id(input.postId);
      if (!postId || !["cheer", "save", "repost"].includes(String(input.kind))) throw new SocialInteractionStoreError("INVALID_INTERACTION", "Interaction details are not valid.");
      await socialInteractionStore().setDesired(access.actor, postId, input.kind as "cheer" | "save" | "repost", false);
      return privateJson({ ok: true });
    }
    if (isTargetChange(input, "block")) {
      await socialInteractionStore().setBlock(access.actor, await targetProfileId(input), false);
      return privateJson({ ok: true });
    }
    if (isTargetChange(input, "mute")) {
      await socialInteractionStore().setMute(access.actor, await targetProfileId(input), false);
      return privateJson({ ok: true });
    }
    return publicApiError("Interaction details are not valid.", "INVALID_INTERACTION", 400, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return storeError(error);
  }
}

async function createCommentResponse(actor: Actor, input: Record<string, unknown>, idempotencyKey: string | null) {
  const postId = id(input.postId);
  const parentId = id(input.parentId);
  if (!postId || (input.parentId !== undefined && !parentId) || !validIdempotencyKey(idempotencyKey)) {
    throw new SocialInteractionStoreError("INVALID_INTERACTION", "Comment request is not valid.");
  }
  const comment = await socialInteractionStore().createComment(actor, postId, {
    body: input.body as string, idempotencyKey, ...(parentId ? { parentId } : {}),
  });
  return privateJson({ comment }, { status: 202 });
}

export async function POST(request: Request): Promise<Response> {
  const input = await body(request);
  if (!input || typeof input.action !== "string") return publicApiError("Request body is not valid.", "MALFORMED_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
  const access = await writeActor(request, {
    bypassFreeze: bypassesSocialFreeze(input.action),
    bypassRateLimit: isUrgentReport(input),
  });
  if ("response" in access) return access.response;
  const idempotencyKey = request.headers.get("idempotency-key");
  try {
    if (input.action === "comment" && allowedKeys(input, ["action", "postId", "body", "parentId"])) {
      return await createCommentResponse(access.actor, input, idempotencyKey);
    }
    if (input.action === "remove_comment" && allowedKeys(input, ["action", "id"])) {
      const commentId = id(input.id);
      if (!commentId) throw new SocialInteractionStoreError("INVALID_INTERACTION", "Choose a comment.");
      await socialInteractionStore().removeComment(access.actor, commentId);
      return privateJson({ ok: true });
    }
    if (input.action === "quote" && allowedKeys(input, ["action", "postId", "body", "visibility"])) {
      const postId = id(input.postId);
      if (!postId || !validIdempotencyKey(idempotencyKey)) throw new SocialInteractionStoreError("INVALID_INTERACTION", "Quote request is not valid.");
      const quote = await socialInteractionStore().createQuote(access.actor, postId, {
        body: input.body as string,
        visibility: input.visibility as "public" | "friends" | "private",
        idempotencyKey,
      });
      return privateJson({ quote }, { status: 202 });
    }
    if (input.action === "feature_update" && allowedKeys(input, ["action", "postId", "status", "response"])) {
      const postId = id(input.postId);
      if (!postId || !validIdempotencyKey(idempotencyKey)) throw new SocialInteractionStoreError("INVALID_INTERACTION", "Feature update request is not valid.");
      const update = await socialInteractionStore().updateFeatureRequest(access.actor, postId, {
        status: input.status as "planned" | "shipped" | "declined",
        response: input.response as string,
        idempotencyKey,
      });
      return privateJson({ update }, { status: 201 });
    }
    if (input.action === "report") {
      const report = await socialInteractionStore().report(access.actor, await reportInput(input));
      return privateJson({ report }, { status: 202 });
    }
    if (input.action === "notification_read" && allowedKeys(input, ["action", "id", "read"])) {
      const notificationId = id(input.id);
      if (!notificationId || typeof input.read !== "boolean") throw new SocialInteractionStoreError("INVALID_INTERACTION", "Notification change is not valid.");
      await socialInteractionStore().markNotificationRead(access.actor, notificationId, input.read);
      return privateJson({ ok: true });
    }
    if (input.action === "report_resolution" && allowedKeys(input, ["action", "id"])) {
      const reportId = id(input.id);
      if (!reportId) throw new SocialInteractionStoreError("INVALID_INTERACTION", "Report resolution is not valid.");
      await socialInteractionStore().resolveReport(access.actor, reportId);
      return privateJson({ ok: true });
    }
    if (input.action === "moderate" && allowedKeys(input, ["action", "kind", "id", "decision"])) {
      const targetId = id(input.id);
      if (!targetId || !["comment", "quote"].includes(String(input.kind)) || !["hide", "restore"].includes(String(input.decision))) {
        throw new SocialInteractionStoreError("INVALID_INTERACTION", "Moderation details are not valid.");
      }
      await socialInteractionStore().moderate(access.actor, {
        kind: input.kind as "comment" | "quote",
        id: targetId,
        action: input.decision as "hide" | "restore",
      });
      return privateJson({ ok: true });
    }
    return publicApiError("Interaction details are not valid.", "INVALID_INTERACTION", 400, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return storeError(error);
  }
}
