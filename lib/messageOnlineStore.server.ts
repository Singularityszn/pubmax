import "server-only";

import { admin, selectStore } from "@/lib/storeBackend";

type Status = { showOnline: boolean; lastSeenAt: string | null };
type Store = {
  beat(userId: string, at?: string): Promise<void>;
  setVisible(userId: string, visible: boolean): Promise<void>;
  read(userIds: readonly string[]): Promise<Map<string, Status>>;
};

const memory = new Map<string, Status>();
export function resetMemoryMessageOnlineStore(): void { memory.clear(); }
export const memoryMessageOnlineStore: Store = {
  async beat(userId, at = new Date().toISOString()) {
    const previous = memory.get(userId);
    if (previous?.lastSeenAt && Date.parse(at) - Date.parse(previous.lastSeenAt) < 20_000) return;
    memory.set(userId, { showOnline: previous?.showOnline ?? true, lastSeenAt: at });
  },
  async setVisible(userId, visible) {
    memory.set(userId, { showOnline: visible, lastSeenAt: memory.get(userId)?.lastSeenAt ?? null });
  },
  async read(userIds) {
    return new Map(userIds.flatMap((id) => {
      const row = memory.get(id);
      return row ? [[id, { ...row }] as const] : [];
    }));
  },
};

const supabaseMessageOnlineStore: Store = {
  async beat(userId) {
    const { error } = await admin().rpc("message_online_beat", { p_user_id: userId });
    if (error) throw error;
  },
  async setVisible(userId, visible) {
    const { error } = await admin().rpc("message_online_set_visible", { p_user_id: userId, p_visible: visible });
    if (error) throw error;
  },
  async read(userIds) {
    if (!userIds.length) return new Map();
    const { data, error } = await admin().from("message_online_status")
      .select("user_id, show_online, last_seen_at").in("user_id", [...userIds]);
    if (error) throw error;
    return new Map((data ?? []).map((row) => [row.user_id, { showOnline: row.show_online, lastSeenAt: row.last_seen_at }]));
  },
};

export function messageOnlineStore(): Store {
  return selectStore(memoryMessageOnlineStore, supabaseMessageOnlineStore);
}

export async function readOnlineHandles(userId: string, handle: string): Promise<string[]> {
  const { isSupabaseConfigured } = await import("@/lib/supabase");
  if (isSupabaseConfigured()) {
    const { data, error } = await admin().rpc("message_online_read", { p_user_id: userId });
    if (error) throw error;
    return (data ?? []).map((row: { handle: string }) => row.handle);
  }
  const [{ memoryMessagesStore }, { profileStore, isProfileTombstoned }, { messageBlockRefusal, messageSuspendedRefusal }] = await Promise.all([
    import("@/lib/messagesStore"), import("@/lib/profileStore"), import("@/lib/messageSafety.server"),
  ]);
  const viewer = (await memoryMessageOnlineStore.read([userId])).get(userId);
  if (viewer?.showOnline === false || await messageSuspendedRefusal(handle)) return [];
  const inbox = await memoryMessagesStore.listConversations(handle);
  if (inbox.status !== "ready") return [];
  const online: string[] = [];
  for (const conversation of inbox.conversations) {
    if (conversation.kind === "group") continue;
    const other = conversation.otherHandle;
    const peer = await profileStore().getByHandle(other);
    if (!peer?.userId || isProfileTombstoned(peer) || await messageSuspendedRefusal(other) || await messageBlockRefusal([handle, other])) continue;
    const [ours, theirs, status] = await Promise.all([
      memoryMessagesStore.listMessages(conversation.id, handle),
      memoryMessagesStore.listMessages(conversation.id, other),
      memoryMessageOnlineStore.read([peer.userId]),
    ]);
    const shown = status.get(peer.userId);
    if (!shown?.showOnline || !shown.lastSeenAt || Date.now() - Date.parse(shown.lastSeenAt) >= 75_000 || !ours || !theirs) continue;
    const peerVisible = new Set(theirs.filter((message) => !message.unsent).map((message) => message.id));
    const shared = ours.filter((message) => !message.unsent && peerVisible.has(message.id));
    if (shared.some((message) => message.senderHandle === handle) && shared.some((message) => message.senderHandle === other)) online.push(other);
  }
  return online;
}
