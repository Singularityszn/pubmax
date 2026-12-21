import type { ImportItem, ImportSource } from "@/lib/pubListImport";
import { PUB_IMPORT_REVIEW_KEY } from "@/lib/planSignIn";

type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** An account id, null for a settled signed-out visitor, undefined while the account is not known. */
export type PubImportViewer = string | null | undefined;

export type PubImportReviewItem = ImportItem & { edited?: true };
export type PubImportReview = {
  restored?: boolean;
  importId: string;
  source: ImportSource | null;
  items: PubImportReviewItem[];
  truncated: boolean;
  missingCount?: number;
};

type HeldReview = { at: number; owner?: string | null; review: PubImportReview };

const MAX_AGE_MS = 30 * 60_000;

function held(session: TabStorage | null): HeldReview | null {
  try {
    const value = JSON.parse(session?.getItem(PUB_IMPORT_REVIEW_KEY) ?? "null") as HeldReview | null;
    return value && Date.now() - value.at < MAX_AGE_MS && Array.isArray(value.review?.items) ? value : null;
  } catch { return null; }
}

/** A list with no `owner` field came from an older build, so nobody can prove it is theirs. */
export function readPubImportReview(session: TabStorage | null, viewer: PubImportViewer): PubImportReview | null {
  if (viewer === undefined) return null;
  const list = held(session);
  return list?.owner === viewer ? list.review : null;
}

/** Keeps a signed-out visitor's list for their sign-in. The pasted lines are not kept. */
export function keepPubImportReview(session: TabStorage | null, review: PubImportReview): void {
  session?.setItem(PUB_IMPORT_REVIEW_KEY, JSON.stringify({
    at: Date.now(),
    owner: null,
    review: { ...review, restored: true, items: review.items.map((item) => ({ ...item, rawLine: item.name })) },
  } satisfies HeldReview));
}

/** Removes the list unless it belongs to somebody else or the viewer is not known. */
export function forgetPubImportReview(session: TabStorage | null, viewer: PubImportViewer): void {
  if (viewer === undefined) return;
  const owner = held(session)?.owner;
  if (typeof owner === "string" && owner !== viewer) return;
  try { session?.removeItem(PUB_IMPORT_REVIEW_KEY); } catch {}
}

/**
 * The account that signs in takes the list that nobody owned. Returns the stored
 * value when the list is theirs, so that the sweep at sign-in can put it back.
 */
export function claimPubImportReview(session: TabStorage | null, userId: string): string | null {
  const list = held(session);
  if (!list || (list.owner !== null && list.owner !== userId)) return null;
  const claimed = JSON.stringify({ ...list, owner: userId } satisfies HeldReview);
  putBackPubImportReview(session, claimed);
  return claimed;
}

export function putBackPubImportReview(session: TabStorage | null, claimed: string | null): void {
  if (claimed === null) return;
  try { session?.setItem(PUB_IMPORT_REVIEW_KEY, claimed); } catch {}
}
