import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { contributionReadRefusalResponse } from "@/lib/contributionReadRefusal.server";
import { resolveContributionIdentity } from "@/lib/contributionIdentity.server";
import { readNativeMessagePushToken } from "@/lib/messagePushToken";
import { nightAreaCityIdForSlug } from "@/lib/nightAreaSlugs";
import { isLimited } from "@/lib/pintDrops";
import { isPriceAlertThreshold } from "@/lib/priceAlert";
import { priceAlertStore } from "@/lib/priceAlertStore";
import { priceAlertSnapshotVersion } from "@/lib/priceAlertSnapshotJob.server";
import { isNativePushConfigured } from "@/lib/pushProvider";
import { validatePushToken } from "@/lib/pushTokenStore";
import { decodeWebPushSubscription, encodeWebPushSubscription } from "@/lib/webPushSubscription";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const owner = await resolveContributionIdentity(request);
  if (!owner.ok) return contributionReadRefusalResponse(owner);
  try {
    const preference = await priceAlertStore().get(owner.accountId);
    return jsonNoStore(preference ? { enabled: true, area: preference.area, thresholdPence: preference.thresholdPence, status: preference.status } : { enabled: false });
  } catch {
    return publicApiError("Price alerts are unavailable. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}

function priceAlertRegistration(value: unknown) {
  if (typeof value !== "string") return null;
  const native = readNativeMessagePushToken(value);
  if (native) {
    if (!validatePushToken(native).ok) return null;
    if (native.platform === "ios" && native.token.length % 2 !== 0) return null;
    if (/^(?:webpush|ios|android):/i.test(native.token)) return null;
    return { token: native.platform === "ios" ? value.toLowerCase() : value, platform: native.platform };
  }
  const subscription = decodeWebPushSubscription(value);
  const token = subscription && encodeWebPushSubscription(subscription);
  return token && validatePushToken({ token, platform: "web" }).ok ? { token, platform: "web" as const } : null;
}

export async function POST(request: Request): Promise<Response> {
  const owner = await resolveContributionIdentity(request);
  if (!owner.ok) return jsonNoStore(owner.body, { status: owner.httpStatus });
  const key = `price-alert:${owner.accountId}`;
  if (await isLimited(key, key, 30, 60_000)) return publicApiError("Too many changes. Try again later.", "RATE_LIMITED", 429);
  let body: Record<string, unknown>;
  try {
    const input: unknown = await request.json();
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error();
    body = input as Record<string, unknown>;
  } catch {
    return publicApiError("Invalid request.", "INVALID_REQUEST", 400);
  }
  try {
    if (body.enabled === false && !("previousToken" in body)) {
      await priceAlertStore().remove(owner.accountId);
      return jsonNoStore({ enabled: false });
    }
    const registration = priceAlertRegistration(body.token);
    const rotating = "previousToken" in body;
    const previous = rotating ? priceAlertRegistration(body.previousToken) : null;
    if (rotating && (!previous || previous.platform === "web" || previous.platform !== registration?.platform || "enabled" in body)) {
      return publicApiError("Invalid notification refresh.", "INVALID_REQUEST", 400);
    }
    if (!registration) {
      return publicApiError("Choose an area and a valid notification subscription. Price alerts use a fixed £5 threshold.", "INVALID_REQUEST", 400);
    }
    if (registration.platform !== "web" && !isNativePushConfigured(registration.platform)) {
      return publicApiError("Price alerts are unavailable on this device. Try again later.", "UNAVAILABLE", 503, { retryable: true });
    }
    if (previous) {
      const refreshed = await priceAlertStore().rotateToken(owner.accountId, previous.token, registration.token);
      return jsonNoStore({ refreshed });
    }
    if (typeof body.area !== "string" || nightAreaCityIdForSlug(body.area) !== "london" || !isPriceAlertThreshold(body.thresholdPence)) {
      return publicApiError("Choose a London area and the fixed £5 threshold.", "INVALID_REQUEST", 400);
    }
    await priceAlertStore().save(owner.accountId, { area: body.area, thresholdPence: body.thresholdPence, token: registration.token }, priceAlertSnapshotVersion());
    const preference = await priceAlertStore().get(owner.accountId);
    if (!preference) throw new Error("Saved price alert is unavailable");
    return jsonNoStore({ enabled: true, area: preference.area, thresholdPence: preference.thresholdPence, status: preference.status });
  } catch {
    return publicApiError("Could not save the price alert. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}
