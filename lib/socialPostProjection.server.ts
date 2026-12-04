import "server-only";

import { socialPostConsentStore } from "@/lib/socialPostConsentStore";
import { socialPostExtraPhotoStore } from "@/lib/socialPostExtraPhotoStore";
import { socialPostReviewStore } from "@/lib/socialPostReviewStore";
import type { SocialPostActor } from "@/lib/socialPostStore";
import { projectSocialVenueNames } from "@/lib/socialPostVenue.server";
import { socialPostVideoStore } from "@/lib/socialPostVideoStore";
import { enrichSocialPostAuthors, type SocialPostDTO } from "@/lib/socialPosts";

// Photos 2 to 4 ride a post the viewer may read: approved, or the viewer's own.
export async function withExtraPhotos(posts: SocialPostDTO[], viewer: { profileId: string }): Promise<SocialPostDTO[]> {
  if (posts.length === 0) return posts;
  const extras = await socialPostExtraPhotoStore().forPosts(posts.map((post) => post.id), viewer);
  return extras.size === 0 ? posts : posts.map((post) => {
    const photos = extras.get(post.id);
    return photos ? { ...post, extraPhotos: photos } : post;
  });
}

// A video rides a post the viewer may read: approved, or the viewer's own.
export async function projectSocialPostVideos(posts: SocialPostDTO[], viewer: { profileId: string }): Promise<SocialPostDTO[]> {
  if (posts.length === 0) return posts;
  const videos = await socialPostVideoStore().forPosts(posts.map((post) => post.id), viewer);
  return posts.flatMap((post) => {
    const video = videos.get(post.id);
    return video ? [{ ...post, video }] : post.ownedByViewer || post.body || post.photo || post.extraPhotos?.some((photo) => photo.moderationState === "approved") ? [post] : [];
  });
}

export async function projectSocialPostVideo(post: SocialPostDTO, viewer: SocialPostActor): Promise<SocialPostDTO> {
  const video = (await socialPostVideoStore().forPosts([post.id], viewer)).get(post.id);
  return video ? { ...post, video } : post;
}

// A score rides the post only beside a venue the viewer is allowed to see.
async function withReviews(posts: SocialPostDTO[]): Promise<SocialPostDTO[]> {
  const scored = posts.filter((post) => post.venueProjected && post.venueId).map((post) => post.id);
  if (scored.length === 0) return posts;
  const reviews = await socialPostReviewStore().forPosts(scored);
  return posts.map((post) => {
    const review = post.venueProjected ? reviews.get(post.id) : undefined;
    return review ? { ...post, review } : post;
  });
}

/**
 * A photo's tags are the ones the tagged person approved for the post's current
 * audience, read for this viewer, or for nobody (null) on the signed-out lane.
 * ONE step for every read, so the consent rule has one owner.
 */
export async function withApprovedTags(posts: SocialPostDTO[], viewer: SocialPostActor | null): Promise<SocialPostDTO[]> {
  const photoPostIds = posts.filter((post) => post.photo).map((post) => post.id);
  if (photoPostIds.length === 0) return posts;
  const tags = await socialPostConsentStore.approvedTags(viewer, photoPostIds);
  return posts.map((post) => post.photo
    ? { ...post, photo: { ...post.photo, tags: tags.get(post.id) ?? [] } }
    : post);
}

/** Everything a page of posts carries beyond the row, the same for every read. */
export async function projectSocialPostPage(posts: SocialPostDTO[], viewer: SocialPostActor): Promise<SocialPostDTO[]> {
  return projectSocialPostVideos(await withExtraPhotos(await withReviews(await enrichSocialPostAuthors(
    await projectSocialVenueNames(await withApprovedTags(posts, viewer)),
  )), viewer), viewer);
}
