import "server-only";

import { randomUUID } from "node:crypto";

import {
  signOutOtherPasswordSessions,
  updatePasswordWithProof,
} from "@/lib/handlePasswordSignIn";
import { getSupabaseAdmin } from "@/lib/supabase";

type PasswordChangePurpose = "account" | "recovery";

type PasswordChangeSession = {
  access_token: string;
  refresh_token: string;
};

type PasswordChangeMarker = {
  proof: string;
  sessionId: string;
  purpose: PasswordChangePurpose;
  mutationId: string;
};

export type AccountPasswordChangeResult =
  | { status: "saved"; session: PasswordChangeSession }
  | { status: "refused"; error: { code?: string | null; message?: string | null } }
  | { status: "unavailable"; passwordSaved: boolean };

function passwordChangeMarker(
  value: unknown,
  sessionId: string,
  purpose: PasswordChangePurpose,
  mutationId: string,
): PasswordChangeMarker | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const marker = value as Record<string, unknown>;
  return typeof marker.proof === "string" && /^[a-f0-9]{64}$/.test(marker.proof)
    && marker.sessionId === sessionId
    && marker.purpose === purpose
    && marker.mutationId === mutationId
    ? { proof: marker.proof, sessionId, purpose, mutationId }
    : null;
}

/**
 * Change one account password with authority that the auth.users trigger can
 * consume. The retained session is the current-password grant or recovery
 * grant, never the older browser session that may have been copied.
 */
export async function changeAccountPassword(
  userId: string,
  sessionId: string,
  session: PasswordChangeSession,
  password: string,
  purpose: PasswordChangePurpose,
): Promise<AccountPasswordChangeResult> {
  const admin = getSupabaseAdmin();
  if (!admin) return { status: "unavailable", passwordSaved: false };

  try {
    const mutationId = randomUUID();
    const authority = await admin.rpc("authorize_account_password_change", {
      p_user_id: userId,
      p_session_id: sessionId,
      p_purpose: purpose,
      p_mutation_id: mutationId,
    });
    const marker = authority.error
      ? null
      : passwordChangeMarker(authority.data, sessionId, purpose, mutationId);
    if (!marker) return { status: "unavailable", passwordSaved: false };

    const updated = await updatePasswordWithProof(
      session.access_token,
      password,
      marker,
    );
    if (!updated) return { status: "unavailable", passwordSaved: false };
    if (!updated.ok) return { status: "refused", error: updated.error };

    if (!(await signOutOtherPasswordSessions(session.access_token))) {
      return { status: "unavailable", passwordSaved: true };
    }
    return { status: "saved", session };
  } catch {
    return { status: "unavailable", passwordSaved: false };
  }
}
