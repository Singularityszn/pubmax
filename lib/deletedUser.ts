import { normalizeHandle } from "@/lib/handleNormalize";

// Account deletion swaps a deleted person's handle in shared rows (messages,
// groups, Rounds) for a marker: "x" and 20 hex characters. The handle claim
// refuses that shape, so a live account never reads as deleted.
const DELETED_USER_MARKER = /^x[0-9a-f]{20}$/;

export const DELETED_USER_LABEL = "Deleted user";

export function isDeletedUserHandle(raw: string | null | undefined): boolean {
  return DELETED_USER_MARKER.test(normalizeHandle(raw));
}
