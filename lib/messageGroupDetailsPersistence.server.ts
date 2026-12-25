import "server-only";

import { cleanGroupTitle, type GroupDetailsChange } from "@/lib/messageGroupThread";
import type { MessageDTO } from "@/lib/messages";
import { admin, errorMessage } from "@/lib/storeBackend";

export type GroupDetailsOutcome =
  | { status: "updated"; message: MessageDTO; previousPhotoGeneration: string | null }
  | { status: "unchanged" | "not-found" | "invalid" | "unavailable" };

export async function withVisibilityFallback<T extends { error: { code?: string; message: string } | null }>(
  read: (withSequence: boolean) => PromiseLike<T>,
): Promise<T> {
  const result = await read(true);
  const error = result.error;
  if (error && (error.code === "42703" || error.code === "PGRST204") && /visibility_sequence|deleted_sequence/.test(error.message)) {
    return await read(false);
  }
  return result;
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
