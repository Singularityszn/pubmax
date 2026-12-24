import "server-only";

// The Been card share link. The same signing pattern as the borough bingo and
// top-ten shares (lib/boroughBingoShare.server.ts): when the owner taps "Share
// your Been card", the server counts their Been list itself, picks their
// cheapest public pint, and signs both with the time. The page and its card
// verify the signature, so nobody can make a link for somebody else or type a
// bigger number into one. The owner's mint lives in lib/beenCardMint.server.ts,
// so this module never imports a read of the Authorization header.

import { identityHandleStore } from "@/lib/identityHandleStore";
import { beenCardDropQualifies } from "@/lib/beenCard";
import { getPintDropById, type PublicDrop } from "@/lib/pintDropLookup";
import { buildPintReceipt, type PintReceipt } from "@/lib/pintReceipt";
import {
  beenCardSharePath,
  mintBeenCardShare,
  verifyBeenCardShare,
  type VerifiedBeenCard,
} from "@/lib/beenCardShareVerify.server";

export { beenCardSharePath, mintBeenCardShare, verifyBeenCardShare };

export type BeenCard = VerifiedBeenCard & {
  verifiedContributor?: true;
  /** The cheapest pint as its receipt, or null when that drop no longer stands. */
  receipt: PintReceipt | null;
};

export type BeenCardReadDeps = {
  accountHandle(handle: string): Promise<string | null>;
  drop(id: string): Promise<PublicDrop | null>;
};

const defaultReadDeps: BeenCardReadDeps = {
  async accountHandle(handle) {
    const resolved = await identityHandleStore().resolve(handle);
    return resolved?.status === "live" ? resolved.currentHandle : null;
  },
  // No viewer: the drop is read as a stranger would read it.
  drop: (id) => getPintDropById(id, undefined, true),
};

/**
 * The card a share link draws, or null for a token that is not ours or an
 * account that left. A failed account read throws. The pint is read again: a
 * drop that is no longer the owner's public priced pint leaves the card and
 * the count stays.
 */
export async function readBeenCard(
  rawHandle: string,
  token: unknown,
  deps: BeenCardReadDeps = defaultReadDeps,
): Promise<BeenCard | null> {
  const verified = verifyBeenCardShare(token, rawHandle);
  if (!verified) return null;
  const handle = await deps.accountHandle(verified.handle);
  if (!handle) return null;
  const card = { ...verified, handle };
  if (!verified.dropId) return { ...card, receipt: null };
  const drop = await deps.drop(verified.dropId).catch(() => null);
  const owner = drop?.visibility === "public"
    ? await deps.accountHandle(drop.handle).catch(() => null)
    : null;
  const ownedDrop = drop && owner === handle ? { ...drop, handle } : null;
  const receipt = ownedDrop && beenCardDropQualifies(ownedDrop, handle) ? buildPintReceipt(ownedDrop) : null;
  return { ...card, receipt, ...(receipt && ownedDrop?.verifiedContributor ? { verifiedContributor: true as const } : {}) };
}
