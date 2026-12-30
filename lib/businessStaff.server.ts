import "server-only";

import { profilePublicPresence } from "@/lib/accountPublicAccess.server";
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

export async function changeStaff(venueId: string, actor: string, change: StaffAction) {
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
  if (!member?.userId || member.handle !== change.handle || member.userId === actor || await profilePublicPresence(member) !== "visible") return false;
  if (sender) {
    const blocked = await selectStore(async () => socialMemoryBlocked, () => readSocialBlocksBetween([sender.id], [member.id]))();
    if (blocked(sender.id, member.id)) return false;
  }
  if (await venueOperatorsStore().isVerifiedOperator(member.userId, venueId)) return false;
  return store.invite(venueId, owner, member.userId, change.role);
}
