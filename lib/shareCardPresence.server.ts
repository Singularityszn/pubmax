import "server-only";

import { isTrustedSigningKeyShared } from "@/lib/trustedSigningKey.server";

// A share card page streams before it can call notFound(), so a forged link
// answered 404 with an empty body. The proxy checks only the token's signature
// here, with no reads, and rewrites a forged link to the not-found page. A
// signed card whose account left is the page's to answer.
// Without a configured key the proxy's key is not the page's, so the page decides.
// The verifiers load only for a share card path: the proxy runs on every page.

const SHARE_CARD_PATH = /^\/u\/([^/]+)\/(been|boroughs|top-ten)\/([^/]+)$/;

type Verify = (token: unknown, handle: string) => unknown;

const verifiers: Record<"been" | "boroughs" | "top-ten", () => Promise<Verify>> = {
  been: async () => (await import("@/lib/beenCardShareVerify.server")).verifyBeenCardShare,
  boroughs: async () => (await import("@/lib/boroughBingoShareVerify.server")).verifyBoroughBingoShare,
  "top-ten": async () => (await import("@/lib/passportTopTenShare.server")).verifyTopTenShare,
};

export function decodeShareParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** True only for a share card path whose token this server did not sign. Any other path is false. */
export async function servesForgedShareCard(pathname: string): Promise<boolean> {
  const match = SHARE_CARD_PATH.exec(pathname);
  if (!match || !isTrustedSigningKeyShared()) return false;
  const [, handle = "", kind = "", token = ""] = match;
  const verify = await verifiers[kind as keyof typeof verifiers]();
  return !verify(decodeShareParam(token), decodeShareParam(handle));
}
