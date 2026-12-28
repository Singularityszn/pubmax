import type { Session } from "@supabase/supabase-js";

import { checkPassword, passwordSavedBeforeFailure } from "@/lib/passwordPolicy";

type RecoveryResult =
  | { status: "saved"; session: Session }
  | { status: "invalid" }
  | { status: "sign-in" }
  | { status: "retry"; passwordSaved: boolean; message: string; field?: "password" };

type FetchLike = typeof fetch;

export async function createPasswordRecoveryFinisher(tokenHash: string) {
  return Object.assign(passwordRecoveryFinisher(tokenHash), {
    dispose: () => {},
  });
}

function recoverySession(value: unknown): Session | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<Session>;
  return typeof candidate.access_token === "string"
    && typeof candidate.refresh_token === "string"
    && !!candidate.user
    && typeof candidate.user.id === "string"
    ? candidate as Session
    : null;
}

/** The reset token and chosen password cross one server-controlled boundary. */
export function passwordRecoveryFinisher(
  tokenHash: string,
  fetchImpl: FetchLike = fetch,
) {
  let session: Session | null = null;
  let passwordSaved = false;
  let proof: { recoveryTokenHash: string } | { recoveryRetry: string } = { recoveryTokenHash: tokenHash };
  return async (
    password: string,
    current: () => boolean = () => true,
  ): Promise<RecoveryResult> => {
    const retry = (message: string, field?: "password"): RecoveryResult => ({
      status: "retry",
      passwordSaved,
      message,
      ...(field ? { field } : {}),
    });
    const cancelled = () => retry(
      passwordSaved
        ? "Your password is saved. Try again to finish signing in."
        : "Your sign-in changed. Try again to continue.",
    );
    if (!current()) return cancelled();
    if (session) return { status: "saved", session };
    const check = checkPassword(password);
    if (!check.ok) return retry(check.message, "password");

    try {
      const response = await fetchImpl("/api/auth/change-password/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...proof, password }),
        signal: AbortSignal.timeout(15_000),
      });
      const body: unknown = await response.json().catch(() => null);
      const record = body && typeof body === "object"
        ? body as Record<string, unknown>
        : null;
      if (
        response.status === 401
        && record?.code === "RECOVERY_PROOF_INVALID"
      ) {
        return { status: "invalid" };
      }
      if (!response.ok) {
        const details = record?.details;
        if (record?.code === "PASSWORD_UPDATE_REFUSED" && details && typeof details === "object" &&
            "recoveryRetry" in details && typeof details.recoveryRetry === "string") {
          proof = { recoveryRetry: details.recoveryRetry };
        }
        if (passwordSavedBeforeFailure(body)) {
          passwordSaved = true;
          return { status: "sign-in" };
        }
        const message = typeof record?.error === "string"
          ? record.error
          : "Could not reset your password. Check your connection and try again.";
        return retry(
          message,
          record?.code === "INVALID_PASSWORD"
            || record?.code === "PASSWORD_UPDATE_REFUSED"
            ? "password"
            : undefined,
        );
      }
      session = recoverySession(record?.session);
      if (!session) return { status: "sign-in" };
      passwordSaved = true;
      return current() ? { status: "saved", session } : cancelled();
    } catch {
      return retry(
        "Could not reset your password. Check your connection and try again.",
      );
    }
  };
}
