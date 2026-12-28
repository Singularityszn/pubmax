import "server-only";

import {
  hasConfirmedAltText,
  type MomentConsent,
  type MomentConsentStatus,
  type NightMemory,
  type NightMoment,
  type NightStory,
  type StoryContributor,
} from "@/lib/nightMemory";
import { NIGHT_MOMENT_PHOTO_TTL_SECONDS, PUBLIC_RECAP_PHOTO_TTL_SECONDS, signedNightMomentPhotoUrl } from "@/lib/nightMomentMedia";
import { unprovenPlanMoments } from "@/lib/planMomentProof.server";
import { memoryProfileStore, profileStore } from "@/lib/profileStore";
import { readInChunks } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { lookupCanonicalVenue } from "@/lib/venueIndex";

export type WorkspaceMoment = Pick<NightMoment, "id" | "kind" | "caption" | "venueId" | "occurredAt"> & {
  ownedByCaller: boolean;
  /** The member who added it. Null when that person has left the Story. */
  ownerHandle: string | null;
  venueName: string | null;
  consent: MomentConsentStatus;
  // Alt-text authoring at review time. `hasPhoto` gates the field's presence;
  // `altText` is disclosed only to the photo's OWNER (their own words to edit);
  // `altTextConfirmed` is a plain boolean anyone in the workspace can see so a
  // host knows whether a contributor's photo is publication-ready.
  hasPhoto: boolean;
  /** Short-lived. Somebody else's photo needs their approval and their membership. */
  mediaUrl: string | null;
  altText: string | null;
  altTextConfirmed: boolean;
  /** A pub that a finished Plan put here, with no proven check-in. It stays private. */
  unvisited?: true;
};

type Member = { member: StoryContributor; handle: string | null };

export async function readWorkspaceMemberProfiles(members: readonly StoryContributor[]) {
  const store = profileStore();
  if (store === memoryProfileStore) {
    return Promise.all(members.map(async (member) => ({ member, profile: await store.getByUserId(member.profileId) })));
  }
  // A Story contributor's profile_id references auth.users.id.
  const userIds = [...new Set(members.map((member) => member.profileId.trim()).filter(Boolean))];
  const rows = await readInChunks(userIds, async (chunk) => {
    const { data, error } = await requireSupabaseAdmin().from("profiles").select("user_id, handle").in("user_id", chunk);
    if (error) throw new Error(error.message);
    return data ?? [];
  });
  const byUserId = new Map(rows.map((row) => [row.user_id, { handle: String(row.handle) }]));
  return members.map((member) => ({ member, profile: byUserId.get(member.profileId.trim()) ?? null }));
}

async function venueNameOf(venueId: string | null): Promise<string | null> {
  if (!venueId) return null;
  const lookup = await lookupCanonicalVenue(venueId).catch(() => null);
  return lookup?.status === "found" ? lookup.venue.name : null;
}

/** The Moments one member may see: their own, and what each other owner approved. */
export async function projectWorkspaceMoments(input: {
  actorId: string;
  story: NightStory;
  moments: NightMoment[];
  consents: MomentConsent[];
  members: Member[];
  readMemory: (memoryId: string) => Promise<NightMemory | null>;
}): Promise<WorkspaceMoment[]> {
  const { actorId, story } = input;
  const accepted = new Map(input.members.flatMap(({ member, handle }) =>
    member.status === "accepted" ? [[member.profileId, handle] as const] : []));
  const visible = input.moments.flatMap((moment) => {
    const ownedByCaller = moment.ownerId === actorId;
    const consent = input.consents.find((item) => item.momentId === moment.id)?.status ?? "pending";
    const disclosed = ownedByCaller || (
      consent === "approved"
      && (story.status === "draft" || story.publishedMomentIds.includes(moment.id))
    );
    return disclosed ? [{ moment, ownedByCaller, consent }] : [];
  });
  const unproven = await unprovenPlanMoments(story.memoryId, input.readMemory, visible.map(({ moment }) => moment));
  return Promise.all(visible.map(async ({ moment, ownedByCaller, consent }) => ({
    id: moment.id,
    kind: moment.kind,
    caption: moment.caption,
    venueId: moment.venueId,
    venueName: await venueNameOf(moment.venueId),
    occurredAt: moment.occurredAt,
    ownedByCaller,
    ownerHandle: accepted.get(moment.ownerId) ?? null,
    consent,
    hasPhoto: Boolean(moment.mediaObjectKey),
    // A signed address cannot be taken back, so somebody else's dies in minutes.
    mediaUrl: accepted.has(moment.ownerId)
      ? await signedNightMomentPhotoUrl(moment.mediaObjectKey, moment.ownerId, ownedByCaller ? NIGHT_MOMENT_PHOTO_TTL_SECONDS : PUBLIC_RECAP_PHOTO_TTL_SECONDS).catch(() => null)
      : null,
    altText: ownedByCaller ? moment.altText : null,
    altTextConfirmed: hasConfirmedAltText(moment),
    ...(unproven.has(moment.id) ? { unvisited: true as const } : {}),
  })));
}
