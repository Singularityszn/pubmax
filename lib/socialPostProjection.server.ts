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

// A named public post in Your circle can show its score without revealing the tagged pub.
async function withReviews(posts: SocialPostDTO[], circle: boolean): Promise<SocialPostDTO[]> {
  const scored = posts.filter(post => (post.venueProjected && post.venueId) ||
    (circle && post.visibility === "public" && post.moderationState === "approved" && post.author.handle && !post.nameHidden))
    .map(post => post.id);
  if (scored.length === 0) return posts;
  const reviews = await socialPostReviewStore().forPosts(scored);
  return posts.map((post) => {
    const review = reviews.get(post.id);
    return review ? { ...post, review } : post;
  });
}

/** Project tags that are visible to this viewer. */
export async function withApprovedTags(posts: SocialPostDTO[], viewer: SocialPostActor | null): Promise<SocialPostDTO[]> {
  if (posts.length === 0) return posts;
  const tags = await socialPostConsentStore.approvedTags(viewer, posts.map((post) => post.id));
  return posts.map((post) => {
    const visibleTags = tags.get(post.id) ?? [];
    return { ...post, tags: visibleTags, ...(post.photo ? { photo: { ...post.photo, tags: visibleTags } } : {}) };
  });
}

/** Everything a page of posts carries beyond the row, the same for every read. */
export async function projectSocialPostPage(posts: SocialPostDTO[], viewer: SocialPostActor, circle = false): Promise<SocialPostDTO[]> {
  return projectSocialPostVideos(await withExtraPhotos(await withReviews(await enrichSocialPostAuthors(
    await projectSocialVenueNames(await withApprovedTags(posts, viewer)),
  ), circle), viewer), viewer);
}
