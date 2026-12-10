import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { ADD_LINK_LIFETIME_MS, ADD_LINK_MAX_ACCEPTS, canAcceptAddLink, parseAddLinkToken } from "@/lib/addLinkToken";
import { isProfileWithdrawnFromPublic } from "@/lib/accountPublicAccess.server";
import { commitMemoryMutualFollow } from "@/lib/followStore";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { admin, selectStore } from "@/lib/storeBackend";

type Action = "create" | "revoke" | "revoke_all" | "accept";
type Outcome = "ok" | "accepted" | "already" | "fallback" | "unavailable";
type Invite = { ownerId: string; ownerUserId: string; expiresAt: number; revoked: boolean; accepts: number; accepted: Set<string> };
const invites = new Map<string, Invite>();

async function memoryWrite(userId: string, target: string, action: Action, hash: string): Promise<Outcome> {
  const profiles = profileStore();
  const actor = await profiles.getByUserId(userId);
  const owner = await profiles.getByHandle(target);
  if (!actor || !owner?.userId || isProfileTombstoned(actor) || isProfileTombstoned(owner)) return "unavailable";
  if (await isProfileWithdrawnFromPublic(actor) || await isProfileWithdrawnFromPublic(owner)) return "unavailable";
  if (socialMemoryBlocked(actor.id, owner.id)) return "unavailable";
  if (action !== "accept") {
    if (actor.id !== owner.id) return "unavailable";
    if (action === "create") invites.set(hash, { ownerId: owner.id, ownerUserId: userId, expiresAt: Date.now() + ADD_LINK_LIFETIME_MS, revoked: false, accepts: 0, accepted: new Set() });
    else if (action === "revoke_all") {
      for (const invite of invites.values()) {
        if (invite.ownerId === owner.id && invite.ownerUserId === userId) invite.revoked = true;
      }
    } else {
      const invite = invites.get(hash);
      if (invite?.ownerId === owner.id) invite.revoked = true;
    }
    return "ok";
  }
  const invite = invites.get(hash);
  if (actor.id === owner.id || !invite || invite.ownerId !== owner.id || invite.ownerUserId !== owner.userId) return "fallback";
  if (invite.accepted.has(userId)) return "already";
  if (!canAcceptAddLink(invite, Date.now())) return "fallback";
  // No await between consuming the capability and writing both edges.
  commitMemoryMutualFollow(actor, owner);
  invite.accepted.add(userId);
  invite.accepts += 1;
  return "accepted";
}

async function durableWrite(userId: string, target: string, action: Action, hash: string): Promise<Outcome> {
  const { data, error } = await admin().rpc("write_add_link_invite", { p_user: userId, p_target: target, p_action: action, p_hash: hash || null });
  if (error) throw new Error(error.message);
  if (!["ok", "accepted", "already", "fallback", "unavailable"].includes(data)) throw new Error("Invalid invite response.");
  return data as Outcome;
}

export async function writeAddLinkInvite(userId: string, target: string, action: Action, rawToken?: unknown) {
  const token = action === "create" ? randomBytes(32).toString("hex") : parseAddLinkToken(rawToken);
  if (!token && action !== "revoke_all") return { status: "fallback" as const };
  const hash = token ? createHash("sha256").update(token).digest("hex") : "";
  const status = await selectStore(memoryWrite, durableWrite)(userId, target, action, hash);
  return action === "create" && status === "ok"
    ? { status, token, expiresAt: new Date(Date.now() + ADD_LINK_LIFETIME_MS).toISOString(), maxAccepts: ADD_LINK_MAX_ACCEPTS }
    : { status };
}
