import "server-only";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { OPEN_PLAN_LIST_LIMIT } from "@/lib/openSocialCrew";
import { resolveOpenMeetingPoint } from "@/lib/openSocialCrew.server";
import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { listAllStoredPintDrops, visibilityOf } from "@/lib/pintDrops";
import { createSocialCrewStore } from "@/lib/socialCrewStore";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV } from "@/lib/socialLaunch";
import { admin, selectStore } from "@/lib/storeBackend";
import { PUB_ACTIVITY_WINDOW_MS, type TonightPubActivity } from "@/lib/tonightPubActivity";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

async function memoryPriceCount(ids: readonly string[], now: number): Promise<number> {
  const rows = listAllStoredPintDrops().filter((drop) => {
    const at = Date.parse(drop.createdAt);
    return ids.includes(drop.venueId) && drop.status === "visible" && visibilityOf(drop) === "public"
      && drop.provenance === "contributor" && drop.priceGbp !== null
      && at > now - PUB_ACTIVITY_WINDOW_MS && at <= now;
  });
  return (await dropWithdrawnAuthors(rows, (drop) => drop.handle)).length;
}

async function durablePriceCount(ids: readonly string[], now: number): Promise<number | null> {
  const { data, count, error } = await admin().from(PINT_DROPS_TABLE)
    .select("handle", { count: "exact" })
    .in("venue_id", [...ids]).eq("visibility", "public").eq("status", "visible")
    .eq("provenance", "contributor").not("price_gbp", "is", null)
    .gt("created_at", new Date(now - PUB_ACTIVITY_WINDOW_MS).toISOString())
    .lte("created_at", new Date(now).toISOString());
  if (error || !data || count !== data.length) return null;
  return (await dropWithdrawnAuthors(data, (row) => row.handle)).length;
}

async function publicPriceCount(ids: readonly string[], now: number) {
  return selectStore<(ids: readonly string[], now: number) => Promise<number | null>>(
    memoryPriceCount, durablePriceCount,
  )(ids, now);
}

async function openCrewMemberships(id: string, ids: readonly string[], now: number): Promise<number | null> {
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) return null;
  const meeting = await resolveOpenMeetingPoint(id);
  if (!meeting.ok || meeting.meetingPoint.kind !== "venue") return null;
  const until = now + PUB_ACTIVITY_WINDOW_MS;
  const rows = await createSocialCrewStore().listOpen({
    city: meeting.meetingPoint.cityId, from: new Date(now).toISOString(), until: new Date(until).toISOString(),
    limit: OPEN_PLAN_LIST_LIMIT,
  });
  // A full city page can omit a crew at this pub.
  if (rows.length === OPEN_PLAN_LIST_LIMIT) return null;
  let memberships = 0;
  for (const row of rows) {
    const start = Date.parse(row.startTime);
    if (row.stopVenueId && ids.includes(row.stopVenueId) && start >= now && start < until) {
      memberships += row.memberCount;
    }
  }
  return memberships;
}

export async function readTonightPubActivity(venueId: string, checkedAt = Date.now()): Promise<TonightPubActivity> {
  const aliases = await loadVenueAliasResolver();
  if (aliases.status !== "ready") return { checkedAt, publicPintDrops: null, openCrewMemberships: null };
  const ids = aliases.storedIds(venueId);
  const [drops, crews] = await Promise.allSettled([
    publicPriceCount(ids, checkedAt), openCrewMemberships(aliases.canonical(venueId), ids, checkedAt),
  ]);
  return {
    checkedAt,
    publicPintDrops: drops.status === "fulfilled" ? drops.value : null,
    openCrewMemberships: crews.status === "fulfilled" ? crews.value : null,
  };
}
