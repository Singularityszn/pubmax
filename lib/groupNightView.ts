import { isDeletedUserHandle } from "@/lib/deletedUser";
import { normalizeHandle } from "@/lib/handleNormalize";
import { isGroupMember } from "@/lib/messageGroupThread";
import type { ConversationDTO, ConversationMembership } from "@/lib/messages";

export type OutingGroup = ConversationMembership & { id: string };

/** A Plan reply never adds anyone to the group chat. */
export function groupNightView(group: OutingGroup, viewer: string, selected: readonly string[]) {
  const host = normalizeHandle(viewer);
  if (group.kind !== "group" || !group.id || !host || isDeletedUserHandle(host) || !isGroupMember(group.handles, host)) return null;
  const invitees = [...new Set(selected.map(normalizeHandle))].filter(
    (member) => member && member !== host && !isDeletedUserHandle(member) && isGroupMember(group.handles, member),
  );
  return { groupId: group.id, invitees };
}

export function canInviteGroup(chat: ConversationDTO, viewer: string): boolean {
  if (chat.kind !== "group" || !Array.isArray(chat.memberHandles)) return false;
  const group = { id: chat.id, kind: chat.kind, handles: chat.memberHandles, title: chat.title ?? null };
  return Boolean(groupNightView(group, viewer, group.handles)?.invitees.length);
}
