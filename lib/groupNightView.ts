import type { AvailabilityBoard } from "@/lib/friendAvailability";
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

/** In a group, only the viewer and the members they chose may be considered. */
export function groupAvailability(board: AvailabilityBoard, group: OutingGroup): AvailabilityBoard | null {
  if (!board.mine) return null;
  const roster = groupNightView(group, board.viewer, board.mine.audience);
  if (!roster) return null;
  const audience = new Set(roster.invitees);
  const friends = board.friends.filter(friend => audience.has(normalizeHandle(friend.handle)) && friend.free);
  if (!friends.length) return null;
  return { ...board, mine: { ...board.mine, audience: friends.map(friend => friend.handle) }, friends };
}

/** A suggestion requires one clear choice in the visible list for everyone free that day. */
export function commonStart<T extends { people: ReadonlySet<string> }>(
  viewer: string, friends: readonly { handle: string }[], pubs: readonly T[],
): T | undefined {
  const people = new Set([normalizeHandle(viewer), ...friends.map(friend => normalizeHandle(friend.handle))]);
  if (people.size < 2 || people.has("")) return undefined;
  const shared = pubs.filter(pub => [...people].every(handle => pub.people.has(handle)));
  return shared.length === 1 ? shared[0] : undefined;
}
