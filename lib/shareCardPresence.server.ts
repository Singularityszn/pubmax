import "server-only";

// A share card page streams before it can call notFound(), so a missing card
// answered 404 with an empty body. The proxy asks here first and rewrites a
// missing card to the not-found page. It asks only whether the card stands:
// the signature and the owner's account, the same reads the page makes.
// The readers load only for a share card path: the proxy runs on every page.

const SHARE_CARD_PATH = /^\/u\/([^/]+)\/(been|boroughs|top-ten)\/([^/]+)$/;

type CardStands = (handle: string, token: string) => Promise<unknown>;

export type ShareCardPresenceDeps = Record<"been" | "boroughs" | "top-ten", CardStands>;

const defaultDeps: ShareCardPresenceDeps = {
  been: async (handle, token) => (await import("@/lib/beenCardShare.server")).beenCardStands(handle, token),
  boroughs: async (handle, token) =>
    (await import("@/lib/boroughBingoShare.server")).readBoroughBingoCard(handle, token),
  "top-ten": async (handle, token) =>
    (await import("@/lib/passportTopTenCard.server")).topTenCardStands(handle, token),
};

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** True only for a share card path whose card does not stand. Any other path is false. */
export async function servesMissingShareCard(
  pathname: string,
  deps: ShareCardPresenceDeps = defaultDeps,
): Promise<boolean> {
  const match = SHARE_CARD_PATH.exec(pathname);
  const [, handle = "", kind = "", token = ""] = match ?? [];
  if (!match) return false;
  const card = await deps[kind as keyof ShareCardPresenceDeps](decode(handle), decode(token));
  return !card;
}
