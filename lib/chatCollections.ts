import { visibleShare } from "@/lib/groupPicks";
import type { MessageDTO } from "@/lib/messages";
import { cleanText } from "@/lib/textClean";

export const COLLECTION_NAME_LIMIT = 48;
const prefix = "List · ";

/** A readable caption on the shared pub, never a copy of a member's private lists. */
export function listCaption(value: string) {
  const name = cleanText(value, COLLECTION_NAME_LIMIT);
  return name ? prefix + name : "";
}

export function sharedLists(conversationId: string, rows: readonly MessageDTO[]) {
  const result = new Map<string, { name: string; messages: MessageDTO[] }>();
  for (const row of rows) {
    if (row.attachment?.kind !== "venue" || !row.attachment.card || !row.body.startsWith(prefix) ||
      !visibleShare(conversationId, row)) continue;
    const name = row.body.slice(prefix.length);
    if (listCaption(name) !== row.body) continue;
    const key = name.normalize("NFC").toLowerCase();
    const list = result.get(key) ?? { name, messages: [] };
    list.messages.push(row);
    result.set(key, list);
  }
  return result;
}
