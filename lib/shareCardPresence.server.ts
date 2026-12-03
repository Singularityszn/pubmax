import "server-only";

import { isSupabaseConfigured } from "@/lib/supabase";
import { isTrustedSigningKeyShared } from "@/lib/trustedSigningKey.server";

// A share card page streams before it can call notFound(), so a missing card
// answered 404 with an empty body. The proxy asks here first and rewrites a
// missing card to the not-found page. It asks only whether the card stands:
// the signature and the owner's account, the same reads the page makes.
// The proxy is its own bundle, so in-memory accounts and a process-local key
// are not the page's: without them it checks less, and the page decides.
// The readers load only for a share card path: the proxy runs on every page.

const SHARE_CARD_PATH = /^\/u\/([^/]+)\/(been|boroughs|top-ten)\/([^/]+)$/;

type CardStands = (handle: string, token: string) => Promise<unknown>;

export type ShareCardPresenceDeps = Record<"been" | "boroughs" | "top-ten", CardStands>;

const accountReaders: ShareCardPresenceDeps = {
  been: async (handle, token) => (await import("@/lib/beenCardShare.server")).beenCardStands(handle, token),
  boroughs: async (handle, token) =>
    (await import("@/lib/boroughBingoShare.server")).readBoroughBingoCard(handle, token),
  "top-ten": async (handle, token) =>
    (await import("@/lib/passportTopTenCard.server")).topTenCardStands(handle, token),
};

const signatureReaders: ShareCardPresenceDeps = {
  been: async (handle, token) => (await import("@/lib/beenCardShare.server")).verifyBeenCardShare(token, handle),
  boroughs: async (handle, token) =>
    (await import("@/lib/boroughBingoShare.server")).verifyBoroughBingoShare(token, handle),
  "top-ten": async (handle, token) =>
    (await import("@/lib/passportTopTenShare.server")).verifyTopTenShare(token, handle),
};

function shareCardReaders(): ShareCardPresenceDeps | null {
  if (isSupabaseConfigured()) return accountReaders;
  return isTrustedSigningKeyShared() ? signatureReaders : null;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** True only for a share card path whose card the proxy can tell does not stand. Any other path is false. */
export async function servesMissingShareCard(
  pathname: string,
  readers: () => ShareCardPresenceDeps | null = shareCardReaders,
): Promise<boolean> {
  const match = SHARE_CARD_PATH.exec(pathname);
  const [, handle = "", kind = "", token = ""] = match ?? [];
  const deps = match ? readers() : null;
  if (!deps) return false;
  const card = await deps[kind as keyof ShareCardPresenceDeps](decode(handle), decode(token));
  return !card;
}
