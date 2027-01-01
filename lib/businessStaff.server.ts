import "server-only";

import { profilePublicPresence } from "@/lib/accountPublicAccess.server";
import { accountIsPrivate } from "@/lib/accountVisibility";
import { comparisonPubs } from "@/lib/comparisonPubs.server";
import { profileStore } from "@/lib/profileStore";
import type { Shift, StaffAction, StaffMember } from "@/lib/pubStaff";
import { currentGrant, pubStaffStore } from "@/lib/pubStaffStore";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { readSocialBlocksBetween } from "@/lib/socialRelationships.server";
import { selectStore } from "@/lib/storeBackend";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

export async function staffList(venueId: string): Promise<StaffMember[] | null> {
  const rows = await pubStaffStore().read({ venueId });
  if (!rows) return null;
  const handles = await pubStaffStore().handles(rows.map((row) => row.accountId));
  return rows.map(({ id, role, accepted, accountId }) => ({ id, role, accepted, handle: handles.get(accountId) ?? null }));
}

export async function myShifts(accountId: string): Promise<Shift[]> {
  const rows = await pubStaffStore().read({ accountId });
  if (!rows?.length) return [];
  const pubs = await comparisonPubs(rows.map((row) => row.venueId));
  const live = await Promise.all(rows.map(currentGrant));
  return rows.flatMap(({ id, venueId, role, accepted }, i) => {
    const pub = pubs[i];
    if (!live[i] || pub?.status !== "found" || pub.canonicalId !== venueId || pub.venue.retired) return [];
    return [{ id, venueId, role, accepted, name: pub.venue.name, area: pub.address || pub.venue.borough }];
  });
}

/**
 * Why an invitation was not made. `unknown` covers a missing, closed, withdrawn or blocked account alike: the owner must
 * not learn which. A private account can be invited. It is `unknown` only when it already runs this pub, because
 * `operator` would tell the owner what that person keeps private.
 */
export type InviteProblem = "self" | "listed" | "operator" | "unknown";

/** True when it is saved, false when the pub or the invitation has changed, or what was wrong with the invitation. */
export async function changeStaff(venueId: string, actor: string, change: StaffAction): Promise<boolean | InviteProblem> {
  const store = pubStaffStore();
  if (change.action === "accept" || change.action === "leave") {
    const held = (await store.read({ accountId: actor, venueId }))?.find((row) => row.id === change.id);
    if (!held || (change.action === "accept" && !await currentGrant(held))) return false;
    return store.change(venueId, actor, change.action, change.id);
  }
  const owner = await venueOperatorsStore().getForAccountVenue(actor, venueId);
  if (owner?.verificationState !== "verified") return false;
  if (change.action !== "invite") return store.change(venueId, actor, change.action, change.id);
  const [member, sender] = await Promise.all([profileStore().getByHandle(change.handle), profileStore().getByUserId(actor)]);
  if (!member?.userId || member.handle !== change.handle) return "unknown";
  if (member.userId === actor) return "self";
  // The owner's own staff list already shows these people, so this tells them nothing new.
  if ((await store.read({ venueId, accountId: member.userId }))?.length) return "listed";
  if (await profilePublicPresence(member) !== "visible") return "unknown";
  if (sender) {
    const blocked = await selectStore(async () => socialMemoryBlocked, () => readSocialBlocksBetween([sender.id], [member.id]))();
    if (blocked(sender.id, member.id)) return "unknown";
  }
  if (await venueOperatorsStore().isVerifiedOperator(member.userId, venueId)) return accountIsPrivate(member.visibility) ? "unknown" : "operator";
  return store.invite(venueId, owner, member.userId, change.role);
}
