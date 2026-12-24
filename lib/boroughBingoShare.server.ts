import "server-only";

// The borough bingo share link (launch review D8). Borough bingo is the
// owner's own card, so nothing reads it in public. When the owner taps
// "Share your card" at 11, 22 or 33 boroughs, the server counts their stamps
// itself, signs the highest mark reached, and hands back a link carrying the
// signature. The page and its card draw that mark and nothing else: never the
// boroughs, never a pub, never a later count. Nobody can make a link for
// somebody else, because only the owner's own read can mint one. The same
// signing pattern as the top-ten share (lib/passportTopTenShare.server.ts).
// The owner's mint lives in lib/boroughBingoMint.server.ts, so the share page
// and its card never import a read of the Authorization header.

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { profileStore } from "@/lib/profileStore";
import {
  boroughBingoSharePath,
  mintBoroughBingoShare,
  verifyBoroughBingoShare,
  type VerifiedBoroughBingo,
} from "@/lib/boroughBingoShareVerify.server";

export { boroughBingoSharePath, mintBoroughBingoShare, verifyBoroughBingoShare, type VerifiedBoroughBingo };

/** The card a share link draws, or null for a token that is not ours or an account that left. A failed read throws. */
export async function readBoroughBingoCard(rawHandle: string, token: unknown): Promise<VerifiedBoroughBingo | null> {
  const verified = verifyBoroughBingoShare(token, rawHandle);
  if (!verified) return null;
  if ((await withdrawnHandles([verified.handle])).has(verified.handle)) return null;
  const profile = await profileStore().getByHandle(verified.handle);
  if (!profile || profile.tombstonedAt) return null;
  return verified;
}
