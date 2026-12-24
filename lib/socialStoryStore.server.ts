import "server-only";

import { createHash } from "node:crypto";
import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { profileImageServePath } from "@/lib/profileImageSlots";
import { prepareSocialPhoto } from "@/lib/socialPostMedia.server";
import type { SocialPostActor } from "@/lib/socialPostStore";
import { resolveSocialVenueId } from "@/lib/socialPostVenue.server";
import { prepareSocialStoryClip } from "@/lib/socialPostVideoStore";
import { socialStoryStorageKey, type SocialStory, type StoryAction, type StoryKind, type StoryState } from "@/lib/socialStories";
import { admin } from "@/lib/storeBackend";
import { isSupabaseConfigured, STORAGE_BUCKET } from "@/lib/supabase";
import { uploadUploadedImageObject } from "@/lib/uploadedImage.server";

type StoryRow = {
  id: string;
  author_id: string;
  author_handle: string;
  author_name: string | null;
  avatar_generation: string | null;
  kind: StoryKind;
  caption: string;
  venue_name: string | null;
  duration_seconds: number | null;
  state: StoryState;
  created_at: string;
  expires_at: string;
  owned: boolean;
  seen: boolean;
};

type StoryInput = { id: string; caption: string; venueId: string | null } & (
  { photo: File; uploadId: null } | { photo: null; uploadId: string }
);

export class StoryWriteError extends Error {
  constructor(message: string, public readonly code: "INVALID_VENUE" | "NOT_FOUND" | "IDEMPOTENCY_CONFLICT") {
    super(message);
  }
}

/** `read_social_stories` returns no venue id. A failed read costs the link, never the story. */
async function storyVenueIds(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await admin().from("social_stories").select("id, venue_id").in("id", ids);
  if (error) return new Map();
  return new Map((data as { id: string; venue_id: string | null }[]).flatMap(({ id, venue_id }) => venue_id ? [[id, venue_id]] : []));
}

export async function readSocialStories(actor: SocialPostActor, id: string | null = null): Promise<SocialStory[]> {
  const { data, error } = await admin().rpc("read_social_stories", { p_viewer: actor.profileId, p_story: id });
  if (error) throw error;
  const visible = await dropWithdrawnAuthors(data as StoryRow[], (row) => row.owned ? null : row.author_handle);
  const venueIds = await storyVenueIds(visible.filter((row) => row.venue_name).map((row) => row.id));
  return visible.map((row) => ({
    id: row.id,
    authorHandle: row.author_handle,
    authorName: row.author_name,
    avatarUrl: row.avatar_generation ? profileImageServePath("avatar", row.author_id, row.avatar_generation) : null,
    kind: row.kind,
    caption: row.caption,
    venueName: row.venue_name,
    venueId: venueIds.get(row.id) ?? null,
    durationSeconds: row.duration_seconds,
    state: row.state,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    owned: row.owned,
    seen: row.seen,
  }));
}

export async function readSocialStory(actor: SocialPostActor, id: string): Promise<SocialStory | undefined> {
  return (await readSocialStories(actor, id))[0];
}

export async function actOnSocialStory(actor: SocialPostActor, id: string, action: StoryAction): Promise<boolean> {
  const { data, error } = await admin().rpc("act_on_social_story", { p_viewer: actor.profileId, p_story: id, p_action: action });
  if (error) throw error;
  return data === true;
}

export async function readStoryViewers(actor: SocialPostActor, id: string) {
  const story = await readSocialStory(actor, id);
  if (!story?.owned) return null;
  const { data, error } = await admin().rpc("read_social_story_viewers", { p_author: actor.profileId, p_story: id });
  if (error) throw error;
  const viewers = await dropWithdrawnAuthors(data as { handle: string; seen_at: string }[], (viewer) => viewer.handle);
  return viewers.map(({ handle, seen_at }) => ({ handle, seenAt: seen_at }));
}

async function storyReservation(requestId: string, actor: SocialPostActor, digest: string) {
  const { data, error } = await admin().from("social_stories")
    .select("id, request_digest, state, created_at")
    .eq("author_profile_id", actor.profileId).eq("request_id", requestId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (data.request_digest !== digest) {
    throw new StoryWriteError("That story request was already used.", "IDEMPOTENCY_CONFLICT");
  }
  if (data.state === "deleted" || Date.parse(data.created_at) <= Date.now() - 86_400_000) {
    throw new StoryWriteError("Story not found.", "NOT_FOUND");
  }
  return data;
}

export async function createSocialStory(actor: SocialPostActor, input: StoryInput) {
  const { id: requestId, caption, venueId, uploadId } = input;
  const photo = input.photo ? await prepareSocialPhoto(input.photo) : null;
  const media = uploadId ?? photo?.sha256;
  const kind = uploadId ? "video" : "photo";
  const digest = createHash("sha256").update(JSON.stringify([kind, media, caption, venueId])).digest("hex");
  const prior = await storyReservation(requestId, actor, digest);
  if (prior && prior.state !== "uploading") return readSocialStory(actor, prior.id);
  const venue = venueId ? await resolveSocialVenueId(venueId) : null;
  if (venue && !venue.ok) {
    if (venue.unavailable) throw new Error("Venue search is unavailable.");
    throw new StoryWriteError("Choose a pub from the search results.", "INVALID_VENUE");
  }
  const video = uploadId ? await prepareSocialStoryClip(actor, uploadId) : null;
  const db = admin();
  const { error: reservationError } = await db.from("social_stories").upsert({
    request_id: requestId, author_profile_id: actor.profileId, kind, caption, venue_id: venue?.venueId ?? null,
    venue_name: venue?.venueName ?? null, duration_seconds: video?.durationSeconds ?? null, request_digest: digest,
  }, { onConflict: "author_profile_id,request_id", ignoreDuplicates: true });
  if (reservationError) throw reservationError;
  const reservation = await storyReservation(requestId, actor, digest);
  if (!reservation) return undefined;
  const { id } = reservation;
  if (reservation.state !== "uploading") return readSocialStory(actor, id);

  const key = socialStoryStorageKey(id, kind);
  const bucket = db.storage.from(STORAGE_BUCKET);
  if (photo) {
    const error = await uploadUploadedImageObject(key, photo.bytes, "image/jpeg", { upsert: false });
    if (error && !(await bucket.exists(key)).data) throw new Error(error);
  } else if (video) {
    const { error } = await bucket.upload(key, new Blob([video.bytes], { type: "video/mp4" }), { contentType: "video/mp4", upsert: true });
    if (error) throw error;
  }
  const completion = { p_author: actor.profileId, p_story: id, p_state: "approved", p_upload: uploadId };
  const { error } = await db.rpc("complete_social_story_upload", completion);
  if (error) throw error;
  return readSocialStory(actor, id);
}

export async function streamSocialStory(request: Request, story: { id: string; kind: StoryKind }): Promise<Response | null> {
  const { data, error } = await admin().storage.from(STORAGE_BUCKET).createSignedUrl(socialStoryStorageKey(story.id, story.kind), 30);
  if (error || !data?.signedUrl) return null;
  const range = request.headers.get("range");
  const upstream = await fetch(data.signedUrl, {
    cache: "no-store", redirect: "error", signal: request.signal,
    headers: range && /^bytes=\d*-\d*$/.test(range) ? { Range: range } : undefined,
  });
  if (!upstream.ok && upstream.status !== 416) {
    await upstream.body?.cancel();
    return null;
  }
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Type": story.kind === "video" ? "video/mp4" : "image/jpeg" });
  for (const field of ["Accept-Ranges", "Content-Range", "Content-Length"]) {
    const value = upstream.headers.get(field);
    if (value) headers.set(field, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

type StoryReview = { id: string; kind: StoryKind; caption: string; created_at: string; reported: boolean; review_revision: number };

export async function storiesForReview(): Promise<StoryReview[]> {
  const { data, error } = await admin().rpc("social_stories_for_review");
  if (error?.code === "PGRST202") return [];
  if (error) throw error;
  return data as StoryReview[];
}

export async function reviewStory(id: string, decision: "approved" | "rejected", expectedRevision: number, category: "child_abuse_imagery" | "terrorism" | null): Promise<boolean> {
  const { data, error } = await admin().rpc("review_social_story", { p_story: id, p_decision: decision, p_expected_revision: expectedRevision, p_category: category });
  if (error) throw error;
  return data === true;
}

export async function purgeSocialStories(): Promise<number> {
  if (!isSupabaseConfigured()) return 0;
  const db = admin();
  const { data, error } = await db.rpc("social_stories_for_cleanup", { p_limit: 100 });
  if (error?.code === "PGRST202") return 0;
  if (error) throw error;
  const rows = data as { id: string; kind: StoryKind }[];
  if (rows.length === 0) return 0;
  const removed = await db.storage.from(STORAGE_BUCKET).remove(rows.map(({ id, kind }) => socialStoryStorageKey(id, kind)));
  if (removed.error) throw removed.error;
  const deleted = await db.from("social_stories").delete().in("id", rows.map(({ id }) => id));
  if (deleted.error) throw deleted.error;
  return rows.length;
}
