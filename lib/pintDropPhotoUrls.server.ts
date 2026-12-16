import "server-only";

import { admin } from "@/lib/storeBackend";
import { STORAGE_BUCKET } from "@/lib/supabase";

// Signed URLs expire (SIGNED_URL_TTL_SEC) so a previously-shared public URL
// cannot keep working after takedown once the bucket is private. The caller
// decides on every read whether a drop's photo may have a URL at all.
const SIGNED_URL_TTL_SEC = 3600;
// A URL is handed out again only while more than half its life remains, so a
// reused URL expires no later than a fresh one and a takedown window never grows.
const REUSE_MIN_REMAINING_MS = 30 * 60_000;
const REUSE_MAX_ENTRIES = 5_000;
const signedUrls = new Map<string, { url: string; expiresAt: number }>();

function reusableSignedUrl(key: string, now: number): string | null {
  const entry = signedUrls.get(key);
  if (!entry) return null;
  signedUrls.delete(key);
  if (entry.expiresAt - now <= REUSE_MIN_REMAINING_MS) return null;
  signedUrls.set(key, entry);
  return entry.url;
}

/** `signedAt` is read before the Storage call, so the recorded expiry is never late. */
function rememberSignedUrl(key: string, url: string, signedAt: number): void {
  signedUrls.delete(key);
  signedUrls.set(key, { url, expiresAt: signedAt + SIGNED_URL_TTL_SEC * 1000 });
  for (const oldest of signedUrls.keys()) {
    if (signedUrls.size <= REUSE_MAX_ENTRIES) break;
    signedUrls.delete(oldest);
  }
}

export function forgetSignedUrls(keys: readonly string[]): void {
  for (const key of keys) signedUrls.delete(key);
}

/** Resolve one Storage object to a short-lived signed URL, or null when denied. */
export async function resolveStorageUrl(
  key: string | null | undefined,
  grant: boolean,
): Promise<string | null> {
  if (!key || !grant) return null;
  const signedAt = Date.now();
  const reused = reusableSignedUrl(key, signedAt);
  if (reused) return reused;
  try {
    const { data, error } = await admin()
      .storage.from(STORAGE_BUCKET)
      .createSignedUrl(key, SIGNED_URL_TTL_SEC);
    if (error || !data?.signedUrl) return null;
    rememberSignedUrl(key, data.signedUrl, signedAt);
    return data.signedUrl;
  } catch {
    return null;
  }
}

/** Resolve many Storage keys to signed URLs. Fresh ones are reused, and the rest are signed in parallel chunks. */
export async function resolveStorageUrlsBatch(
  keys: readonly (string | null | undefined)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(keys.filter((k): k is string => typeof k === "string" && k.length > 0))];
  const out = new Map<string, string>();
  const signedAt = Date.now();
  const unsigned: string[] = [];
  for (const key of unique) {
    const reused = reusableSignedUrl(key, signedAt);
    if (reused) out.set(key, reused);
    else unsigned.push(key);
  }
  const CHUNK = 100;
  const chunks = Array.from({ length: Math.ceil(unsigned.length / CHUNK) }, (_, i) => unsigned.slice(i * CHUNK, (i + 1) * CHUNK));
  await Promise.all(chunks.map(async (chunk) => {
    try {
      const { data, error } = await admin()
        .storage.from(STORAGE_BUCKET)
        .createSignedUrls(chunk, SIGNED_URL_TTL_SEC);
      if (error || !data) return;
      for (const row of data) {
        if (!row.path || !row.signedUrl || row.error) continue;
        out.set(row.path, row.signedUrl);
        rememberSignedUrl(row.path, row.signedUrl, signedAt);
      }
    } catch {
      // Fall through: callers treat missing keys as null URLs.
    }
  }));
  return out;
}
