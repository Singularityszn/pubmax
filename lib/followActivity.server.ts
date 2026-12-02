import "server-only";

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { resolveFollowRelation } from "@/lib/followRelation";
import { followStore } from "@/lib/followStore";
import { identityHandleStore } from "@/lib/identityHandleStore";
import type { NotificationDTO } from "@/lib/notifications";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { admin } from "@/lib/storeBackend";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

type ActorIdentity = { handle: string; tombstoned: boolean };

async function currentActorIdentities(actors: string[]): Promise<Map<string, ActorIdentity>> {
  if (!isSupabaseConfigured()) {
    return new Map(await Promise.all(actors.map(async (actor) => {
      const profile = await profileStore().getByHandle(actor);
      if (profile) return [actor, { handle: profile.handle, tombstoned: isProfileTombstoned(profile) }] as const;
      const resolved = await identityHandleStore().resolve(actor);
      return [actor, { handle: resolved?.currentHandle ?? actor, tombstoned: resolved?.status === "gone" }] as const;
    })));
  }

  const { data: profiles, error: profileError } = await admin()
    .from("profiles").select("handle,tombstoned_at").in("handle", actors);
  if (profileError) throw new Error("Could not resolve actors for Activity.");
  const identities = new Map<string, ActorIdentity>((profiles ?? []).map(({ handle, tombstoned_at }) => [
    handle, { handle, tombstoned: Boolean(tombstoned_at) },
  ]));
  const missing = actors.filter((actor) => !identities.has(actor));
  if (missing.length > 0) {
    const { data: aliases, error: aliasError } = await requireSupabaseAdmin()
      .from("profile_handle_aliases").select("handle,profiles!inner(handle,tombstoned_at)").in("handle", missing);
    if (aliasError) throw new Error("Could not resolve aliases for Activity.");
    for (const alias of aliases ?? []) {
      identities.set(alias.handle, { handle: alias.profiles.handle, tombstoned: Boolean(alias.profiles.tombstoned_at) });
    }
  }
  return new Map(actors.map((actor) => [actor, identities.get(actor) ?? { handle: actor, tombstoned: false }]));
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
    const identities = await currentActorIdentities(actors);
    const currentActors = [...new Set([...identities.values()].map(({ handle }) => handle))];
    const [blocked, withdrawn, edges] = await Promise.all([
      blockedActors(viewer, currentActors),
      withdrawnHandles(currentActors),
      followStore().edgesWith(viewer, currentActors),
    ]);
    const seen = new Set<string>();
    return notifications.flatMap((item) => {
      if (item.kind !== "follow") return [item];
      const identity = identities.get(item.actorHandle)!;
      const actor = identity.handle;
      if (blocked.has(actor) || withdrawn.has(actor)) return [];
      const notification = { ...item, actorHandle: actor };
      if (identity.tombstoned || seen.has(actor) || !edges.followers.has(actor)) return [notification];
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
