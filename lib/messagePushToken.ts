import { decodeWebPushSubscription } from "@/lib/webPushSubscription";

// The private registry already stores an opaque string. Tag native tokens so
// they can share its ordering and session checks with browser subscriptions.
export function readNativeMessagePushToken(value: string): { platform: "ios" | "android"; token: string } | null {
  if (value.length > 2_048) return null;
  const token = value.slice(value.indexOf(":") + 1);
  if (value.startsWith("ios:") && /^[a-f0-9]+$/i.test(token)) return { platform: "ios", token };
  if (value.startsWith("android:") && /^[a-z0-9_:.-]+$/i.test(token)) return { platform: "android", token };
  return null;
}

export function messagePushTokenKey(value: string): string | null {
  if (readNativeMessagePushToken(value)) return value;
  return decodeWebPushSubscription(value)?.endpoint ?? null;
}
