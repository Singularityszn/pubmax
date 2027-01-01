const SAFE_FALLBACK_MESSAGE = "Something went wrong. Try again.";

const OFFLINE_RETRY_MESSAGE = "You're offline. Reconnect, then try again.";
export const RATE_LIMIT_RETRY_MESSAGE = "Wait a moment, then try again.";

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** Prefer offline copy for share, copy, and retry surfaces when the browser is offline. */
export function offlineOrMessage(onlineMessage: string): string {
  return isBrowserOffline() ? OFFLINE_RETRY_MESSAGE : onlineMessage;
}

function safeFallback(fallback: string): string {
  return typeof fallback === "string" && fallback.trim()
    ? fallback.trim()
    : SAFE_FALLBACK_MESSAGE;
}

/** Read a response body only when its media type promises JSON. */
export async function readApiJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) return null;
  return response.json().catch(() => null);
}

/** Read only human-facing API error copy from an untrusted response body. */
export function errorMessageFrom(body: unknown, fallback: string): string {
  const safeMessage = safeFallback(fallback);
  if (!body || typeof body !== "object") return safeMessage;

  const error = (body as { error?: unknown }).error;
  const message = typeof error === "string" ? error
    : error && typeof error === "object" ? (error as { message?: unknown }).message
      : undefined;
  if (typeof message === "string" && message.trim() && message.trim() !== SAFE_FALLBACK_MESSAGE) {
    return /^too many requests[.!]?$/i.test(message.trim())
      ? RATE_LIMIT_RETRY_MESSAGE
      : message.trim();
  }
  return safeMessage;
}
