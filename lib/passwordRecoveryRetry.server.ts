import "server-only";

import { hkdfSync, randomBytes, subtle } from "node:crypto";
import type { Session } from "@supabase/supabase-js";

import type { PasswordChangeMarker } from "@/lib/accountPasswordChange.server";
import { trustedSigningKey } from "@/lib/trustedSigningKey.server";

type RecoveryRetry = {
  session: Pick<Session, "access_token" | "refresh_token" | "expires_at" | "expires_in" | "token_type"> & {
    user: Pick<Session["user"], "id" | "email">;
  };
  marker: PasswordChangeMarker;
  expiresAt: number;
};

function recoveryKey() {
  const key = hkdfSync("sha256", trustedSigningKey(), "", "pubmax:password-recovery-retry:v1", 32);
  return subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// Only the unfinished mutation travels back to this form. The database consumes
// its proof on save, even if two submissions arrive before the deadline.
export async function sealRecoveryRetry(retry: RecoveryRetry): Promise<string> {
  const iv = randomBytes(12);
  const encrypted = await subtle.encrypt(
    { name: "AES-GCM", iv }, await recoveryKey(), Buffer.from(JSON.stringify(retry)),
  );
  return Buffer.concat([iv, Buffer.from(encrypted)]).toString("base64url");
}

export async function openRecoveryRetry(value: unknown): Promise<RecoveryRetry | null> {
  if (typeof value !== "string" || !value) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    const clear = await subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12) }, await recoveryKey(), bytes.subarray(12),
    );
    const retry: RecoveryRetry = JSON.parse(Buffer.from(clear).toString());
    return retry.expiresAt > Date.now() && retry.marker.purpose === "recovery" ? retry : null;
  } catch {
    return null;
  }
}
