// supabase-js removes the stored session after every refused refresh of an expired token, also after a
// limit or the login page of a network. Only a real refusal may remove it. A person who signs out takes
// it out of the storage first (lib/browserSessionStore.ts), so nothing here holds it back.

import { refusesRefreshToken } from "@/lib/authRefreshRefusal";

let held: { storage: Storage; key: string; refreshToken: string } | null = null;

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
  return held?.key === key && refreshTokenIn(held.storage.getItem(key)) === held.refreshToken;
}
