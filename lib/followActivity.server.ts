import "server-only";

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { resolveFollowRelation } from "@/lib/followRelation";
import { followStore } from "@/lib/followStore";
import { identityHandleStore } from "@/lib/identityHandleStore";
import type { NotificationDTO } from "@/lib/notifications";
import { profileStore } from "@/lib/profileStore";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { admin } from "@/lib/storeBackend";
import { isSupabaseConfigured } from "@/lib/supabase";

async function currentActorHandles(actors: string[]): Promise<Map<string, string>> {
  if (!isSupabaseConfigured()) {
    return new Map(await Promise.all(actors.map(async (actor) => [
      actor,
      (await profileStore().getByHandle(actor))?.handle ??
        (await identityHandleStore().resolve(actor))?.currentHandle ?? actor,
    ] as const)));
  }

  const { data: profiles, error: profileError } = await admin()
    .from("profiles").select("handle").in("handle", actors);
  if (profileError) throw new Error("Could not resolve actors for Activity.");
  const handles = new Map((profiles ?? []).map(({ handle }) => [handle, handle]));
  const missing = actors.filter((actor) => !handles.has(actor));
  if (missing.length > 0) {
    const { data: aliases, error: aliasError } = await admin()
      .from("profile_handle_aliases").select("handle,profiles!inner(handle)").in("handle", missing);
    if (aliasError) throw new Error("Could not resolve aliases for Activity.");
    for (const alias of aliases ?? []) {
      handles.set(alias.handle, alias.profiles.handle);
    }
  }
  return new Map(actors.map((actor) => [actor, handles.get(actor) ?? actor]));
}

async function blockedActors(viewer: string, actors: string[]): Promise<Set<string>> {
  const profiles = profileStore();
  const recipient = await profiles.getByHandle(viewer);
  if (!recipient) return new Set();
  if (!isSupabaseConfigured()) {
    const blocked = await Promise.all(actors.map(async (actor) => {
      const profile = await profiles.getByHandle(actor);
      return profile && socialMemoryBlocked(recipient.id, profile.id) ? actor : null;
    }));
    return new Set(blocked.filter((actor) => actor !== null));
  }

  const [outgoing, incoming] = await Promise.all([
    admin().from("social_blocks").select("actor:blocked_profile_id!inner(handle)")
      .eq("blocker_profile_id", recipient.id).in("actor.handle", actors),
    admin().from("social_blocks").select("actor:blocker_profile_id!inner(handle)")
      .eq("blocked_profile_id", recipient.id).in("actor.handle", actors),
  ]);
  if (outgoing.error || incoming.error) throw new Error("Could not check blocks for Activity.");
  const rows = [...outgoing.data, ...incoming.data] as unknown as { actor: { handle: string } }[];
  return new Set(rows.map(({ actor }) => actor.handle));
}

export async function projectFollowActivity(
  viewer: string,
  notifications: NotificationDTO[],
): Promise<NotificationDTO[]> {
  const actors = [...new Set(notifications.filter((item) => item.kind === "follow").map((item) => item.actorHandle))];
  if (actors.length === 0) return notifications;
  try {
    const handles = await currentActorHandles(actors);
    const currentActors = [...new Set(handles.values())];
    const [blocked, withdrawn, edges] = await Promise.all([
      blockedActors(viewer, currentActors),
      withdrawnHandles(currentActors),
      followStore().edgesWith(viewer, currentActors),
    ]);
    const seen = new Set<string>();
    return notifications.flatMap((item) => {
      if (item.kind !== "follow") return [item];
      const actor = handles.get(item.actorHandle)!;
      if (blocked.has(actor) || withdrawn.has(actor)) return [];
      const notification = { ...item, actorHandle: actor };
      if (seen.has(actor) || !edges.followers.has(actor)) return [notification];
      seen.add(actor);
      return [{
        ...notification,
        followRelation: resolveFollowRelation({ viewerFollowing: edges.following.has(actor), followsViewer: true }),
      }];
    });
  } catch {
    return notifications.filter((item) => item.kind !== "follow");
  }
}
