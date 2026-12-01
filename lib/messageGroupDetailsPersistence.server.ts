import "server-only";

import { cleanGroupTitle, type GroupDetailsChange } from "@/lib/messageGroupThread";
import type { MessageDTO } from "@/lib/messages";
import { admin, errorMessage } from "@/lib/storeBackend";

export type GroupDetailsOutcome =
  | { status: "updated"; message: MessageDTO; previousPhotoGeneration: string | null }
  | { status: "unchanged" | "not-found" | "invalid" | "unavailable" };

const COLUMN_RETRY_MS = 30_000;
let groupEventRetryAt = 0;
let groupPhotoRetryAt = 0;

export function groupPhotoColumnSuffix(): string {
  return Date.now() >= groupPhotoRetryAt ? ", group_photo_generation" : "";
}

export function messageEventColumns(): string {
  return Date.now() >= groupEventRetryAt ? "unsent_at, group_event" : "unsent_at";
}

function missingDetailsColumn(error: { code?: string; message: string } | null, column: string): boolean {
  return !!error && (error.code === "42703" || error.code === "PGRST204") && error.message.includes(column);
}

export async function withGroupEventFallback<T extends { error: { code?: string; message: string } | null }>(
  read: () => PromiseLike<T>,
): Promise<T> {
  const result = await read();
  if (!missingDetailsColumn(result.error, "group_event")) return result;
  groupEventRetryAt = Date.now() + COLUMN_RETRY_MS;
  return await read();
}

export async function withVisibilityFallback<T extends { error: { code?: string; message: string } | null }>(
  read: (withSequence: boolean) => PromiseLike<T>,
): Promise<T> {
  const result = await withGroupEventFallback(() => read(true));
  const error = result.error;
  if (error && (error.code === "42703" || error.code === "PGRST204") && /visibility_sequence|deleted_sequence/.test(error.message)) {
    return await withGroupEventFallback(() => read(false));
  }
  return result;
}

export async function withGroupPhotoFallback<T extends { error: { code?: string; message: string } | null }>(
  read: () => PromiseLike<T>,
): Promise<T> {
  const result = await read();
  if (!missingDetailsColumn(result.error, "group_photo_generation")) return result;
  groupPhotoRetryAt = Date.now() + COLUMN_RETRY_MS;
  return await read();
}

export async function updateDurableGroupDetails(
  conversationId: string,
  me: string,
  change: GroupDetailsChange,
  toMessage: (row: Record<string, unknown>) => MessageDTO,
): Promise<GroupDetailsOutcome> {
  const title = "title" in change ? cleanGroupTitle(change.title) : null;
  if ("title" in change && !title) return { status: "invalid" };
  try {
    const { data, error } = await admin().rpc("update_group_chat_details", {
      p_conversation_id: conversationId,
      p_handle: me,
      p_title: title,
      p_update_photo: "photoGeneration" in change,
      p_photo_generation: "photoGeneration" in change ? change.photoGeneration : null,
    }).maybeSingle();
    if (error) throw error;
    groupEventRetryAt = 0;
    groupPhotoRetryAt = 0;
    if (!data) return { status: "not-found" };
    const row = data as { event: Record<string, unknown> | null; previous_photo_generation: string | null };
    if (!row.event) return { status: "unchanged" };
    return {
      status: "updated",
      message: toMessage(row.event),
      previousPhotoGeneration: row.previous_photo_generation,
    };
  } catch (error) {
    console.error("[messages] updateGroupDetails failed:", errorMessage(error));
    return { status: "unavailable" };
  }
}
