// supabase-js removes the stored session after every refused refresh of an expired token, also after a
// limit or the login page of a network. Only a real refusal, or a person who leaves, may remove it.

import type { SupabaseClient } from "@supabase/supabase-js";

import { refusesRefreshToken } from "@/lib/authRefreshRefusal";

let held: { storage: Storage; key: string; refreshToken: string } | null = null;
let leaving = false;

function refreshTokenIn(raw: unknown): string | null {
  try {
    const value: unknown = typeof raw === "string" ? JSON.parse(raw) : null;
    return value && typeof value === "object" && "refresh_token" in value && typeof value.refresh_token === "string" ? value.refresh_token : null;
  } catch { return null; }
}

export async function noteRefreshAnswer(response: Response, body: unknown, storage: Storage | null, key: string): Promise<void> {
  const refreshToken = refreshTokenIn(body);
  if (!storage || !refreshToken) return;
  held = response.ok || await refusesRefreshToken(response) ? null : { storage, key, refreshToken };
}

/** Is this the stored session whose refresh got no clear answer? */
export function holdsSession(key: string): boolean {
  return !leaving && held?.key === key && refreshTokenIn(held.storage.getItem(key)) === held.refreshToken;
}

export async function signOutThisDevice(auth: Pick<SupabaseClient["auth"], "signOut">): Promise<void> {
  leaving = true;
  try {
    await auth.signOut({ scope: "local" });
    // The SDK keeps the answer of a failed refresh for a while, and then it removes nothing.
    if (held && refreshTokenIn(held.storage.getItem(held.key)) === held.refreshToken) {
      held.storage.removeItem(held.key);
      await auth.signOut({ scope: "local" });
    }
    held = null;
  } finally { leaving = false; }
}
