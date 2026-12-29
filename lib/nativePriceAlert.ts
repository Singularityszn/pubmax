import { authedActionFetch } from "@/lib/authedFetch";
import { providerOwnsSession } from "@/lib/authProviderRevision";
import { safeLocalStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";

const KEY = "pubmax:price-alert-device";

export function priceAlertDeviceToken(userId: string): string | null {
  const binding = safeStorageGet(safeLocalStorage(), KEY);
  const prefix = userId + ":";
  return binding?.startsWith(prefix) ? binding.slice(prefix.length) : null;
}

export function rememberPriceAlertDevice(userId: string, token: string | null): void {
  if (!providerOwnsSession("supabase", userId)) return;
  if (!token) {
    if (priceAlertDeviceToken(userId)) safeStorageRemove(safeLocalStorage(), KEY);
    return;
  }
  try { safeLocalStorage()?.setItem(KEY, userId + ":" + token); }
  catch { /* The server already saved this alert. Device storage can be blocked. */ }
}

export function priceAlertDeviceRegistration(platform: "ios" | "android", value: string): string {
  return platform === "ios" ? `ios:${value.toLowerCase()}` : `android:${value}`;
}

export async function refreshPriceAlertDevice(userId: string, token: string, signal: AbortSignal): Promise<void> {
  const previousToken = priceAlertDeviceToken(userId);
  if (!previousToken || token === previousToken || signal.aborted || !providerOwnsSession("supabase", userId)) return;
  const response = await authedActionFetch("/api/price-alert", {
    method: "POST", body: JSON.stringify({ previousToken, token }), signal,
  }, { requiresIdentity: true });
  const result = await response.json() as { refreshed?: boolean };
  if (!response.ok || signal.aborted || priceAlertDeviceToken(userId) !== previousToken) return;
  if (typeof result.refreshed === "boolean") rememberPriceAlertDevice(userId, result.refreshed ? token : null);
}
