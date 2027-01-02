import { visibleShare } from "@/lib/groupPicks";
import type { MessageDTO } from "@/lib/messages";
import { cleanText } from "@/lib/textClean";

export const COLLECTION_NAME_LIMIT = 48;
const mark = " · ";
const prefix = `List${mark}`;

/** A readable caption on the shared pub, never a copy of a member's private lists. */
export function listCaption(value: string) {
  const name = cleanText(value.replaceAll("·", " "), COLLECTION_NAME_LIMIT).trim();
  return name ? prefix + name : "";
}

/** The list a caption names, or null for any other text. Words after the name follow another mark. */
export function captionListName(body: string) {
  const name = body.startsWith(prefix) ? body.slice(prefix.length).split(mark, 1)[0]! : "";
  return name && listCaption(name) === prefix + name ? name : null;
}

export function sharedLists(conversationId: string, rows: readonly MessageDTO[]) {
  const result = new Map<string, { name: string; messages: MessageDTO[] }>();
  for (const row of rows) {
    if (row.attachment?.kind !== "venue" || !row.attachment.card || !visibleShare(conversationId, row)) continue;
    const name = captionListName(row.body);
    if (!name) continue;
    const key = name.normalize("NFC").toLowerCase();
    const list = result.get(key) ?? { name, messages: [] };
    list.messages.push(row);
    result.set(key, list);
  }
  return result;
}
