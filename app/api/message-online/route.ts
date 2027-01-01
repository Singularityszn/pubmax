import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, requireJsonObject } from "@/lib/boundedRequest.server";
import { requireLinkedActor } from "@/lib/messageAuth";
import { messageSuspendedRefusal } from "@/lib/messageSafety.server";
import { messageOnlineStore, readOnlineHandles } from "@/lib/messageOnlineStore.server";
import { isLimited, isRateLimited } from "@/lib/pintDrops";
import { gateHandleAction } from "@/lib/profileOwnership";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";

assertServerEnv();

export async function POST(request: Request): Promise<Response> {
  const actor = await requireLinkedActor(request, "");
  if (!actor.ok) return publicApiErrorFromStatus(actor.error, actor.status);
  let body: Record<string, unknown>;
  try { body = requireJsonObject(await boundedJson(request)); }
  catch { return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400); }
  if (body.action !== "beat" && (body.action !== "setting" || typeof body.visible !== "boolean")) {
    return publicApiError("Unknown action.", "INVALID_REQUEST", 400);
  }
  const rateKey = `message-online:${body.action}:${hashIp(clientIp(request))}`;
  if (await isLimited(rateKey, rateKey, body.action === "beat" ? 600 : 20, 60_000) ||
      (body.action === "beat" && isRateLimited(`message-online-read:${hashActor(actor.userId)}`, Date.now(), 60, 60_000))) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }
  const ownership = await gateHandleAction(request, actor.handle, actor.userId, { requireAccountOwner: true });
  if (!ownership.allowed) return publicApiErrorFromStatus(ownership.error, ownership.status);
  const refusal = await messageSuspendedRefusal(actor.handle);
  if (refusal) return refusal;
  try {
    const store = messageOnlineStore();
    if (body.action === "beat") await store.beat(actor.userId);
    else await store.setVisible(actor.userId, body.visible as boolean);
    const own = (await store.read([actor.userId])).get(actor.userId);
    return jsonNoStore({ available: true, showOnline: own?.showOnline ?? true, online: await readOnlineHandles(actor.userId, actor.handle) });
  } catch {
    if (body.action === "setting") return publicApiError("We couldn't save online status. Try again.", "UNAVAILABLE", 503, { retryable: true });
    return jsonNoStore({ available: false, online: [] });
  }
}
