import { getSaved, type SavedPub, type SavedPubDTO } from "@/lib/savedPubs";

/** The lists this venue is in right now, from the server's fresh answer when
 * there is one and this device's own store when there is not. */
export function listsHolding(
  venueId: string,
  read: readonly Pick<SavedPub, "venueId" | "listType">[] | null,
): string[] {
  const rows = read ?? getSaved();
  return rows.filter((row) => row.venueId === venueId).map((row) => row.listType);
}

/** The lists holding this pub after a press of `listType` that asked for
 * `wanted`, or null when the press cannot be confirmed. A signed-out press has
 * only this device's store to answer it. A signed-in press is judged against
 * the server's own state before it, so it is confirmed only by a server answer
 * that moved that way (another device may change the list at the same
 * time), and then it moves this one chip, never the others. */
export function afterPress(
  signedIn: boolean,
  savedIn: readonly string[],
  venueId: string,
  listType: string,
  wanted: boolean,
  durable: readonly SavedPubDTO[] | null,
  local: readonly SavedPub[],
): string[] | null {
  if (!signedIn) return listsHolding(venueId, local);
  if (!durable) return null;
  const held = durable.some((row) => row.venueId === venueId && row.listType === listType);
  if (held !== wanted) return null;
  const others = savedIn.filter((name) => name !== listType);
  return wanted ? [...others, listType] : others;
}
