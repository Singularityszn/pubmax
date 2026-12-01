import { HIDDEN_NAME_NO_TAGS_MESSAGE, hiddenNamePostRefusal } from "@/lib/socialHiddenName";
import type { SocialPost, SocialPostFields } from "@/lib/socialPosts";

export class SocialPostStoreError extends Error {
  constructor(
    public readonly code:
      | "INVALID_CURSOR"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "EDIT_CONFLICT"
      | "IDEMPOTENCY_CONFLICT"
      | "INVALID_POST"
      | "HIDDEN_NAME_UNAVAILABLE",
    message: string,
  ) {
    super(message);
  }
}

export function contentActuallyChanged(current: SocialPost, next: SocialPostFields): boolean {
  return current.kind !== next.kind ||
    current.body !== next.body ||
    current.hashtags.length !== next.hashtags.length ||
    current.hashtags.some((tag, index) => tag !== next.hashtags[index]) ||
    current.photo?.mediaId !== next.photo?.mediaId ||
    current.photo?.altText !== next.photo?.altText;
}

export function mergedEditFields(
  current: SocialPost,
  changes: Partial<SocialPostFields>,
  options: { existingPhotoAltText?: string; tagHandles?: string[] } | undefined,
): SocialPostFields {
  const merged: SocialPostFields = {
    kind: changes.kind ?? current.kind,
    visibility: changes.visibility ?? current.visibility,
    body: changes.body ?? current.body,
    area: "area" in changes ? changes.area ?? null : current.area,
    venueId: "venueId" in changes ? changes.venueId ?? null : current.venueId,
    hashtags: changes.hashtags ?? current.hashtags,
    commentPolicy: changes.commentPolicy ?? current.commentPolicy,
    // Chosen once, at posting. An edit can neither hide nor reveal the name.
    nameHidden: current.nameHidden,
    photo: "photo" in changes
      ? changes.photo ?? null
      : options?.existingPhotoAltText && current.photo
        ? { ...current.photo, altText: options.existingPhotoAltText }
        : current.photo,
  };
  if (options?.existingPhotoAltText && !current.photo) throw new SocialPostStoreError("INVALID_POST", "That post has no photo description to edit.");
  if (!merged.body && !merged.photo && !current.hasVideo) throw new SocialPostStoreError("INVALID_POST", "Add some words or a photo.");
  if (current.hasVideo && merged.photo && merged.photo.mediaId !== current.photo?.mediaId) throw new SocialPostStoreError("INVALID_POST", "Choose photos or one video.");
  if (merged.kind === "feature_request" && !merged.body) throw new SocialPostStoreError("INVALID_POST", "Add words to a feature request.");
  const hiddenNameRefusal = hiddenNamePostRefusal(merged);
  if (hiddenNameRefusal) throw new SocialPostStoreError("INVALID_POST", hiddenNameRefusal);
  if (merged.nameHidden && (options?.tagHandles?.length ?? 0) > 0) {
    throw new SocialPostStoreError("INVALID_POST", HIDDEN_NAME_NO_TAGS_MESSAGE);
  }
  return merged;
}

const HIDDEN_NAME_UNAVAILABLE_MESSAGE =
  "Posting with your name hidden is not ready yet. Nothing was posted.";

/** PostgREST's "no such function" (PGRST202) or PostgreSQL's 42883. */
function isMissingHiddenNameDoor(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST202" || error.code === "42883" ||
    /create_social_post_hidden_name/i.test(error.message ?? "");
}

/**
 * Before 0191 is applied there is no hidden-name door. Refusing is the whole
 * point: falling back to the named door would publish the post under a name.
 */
export function hiddenNameCreateError(fields: SocialPostFields, error: { code?: string; message?: string }): unknown {
  return fields.nameHidden && isMissingHiddenNameDoor(error)
    ? new SocialPostStoreError("HIDDEN_NAME_UNAVAILABLE", HIDDEN_NAME_UNAVAILABLE_MESSAGE)
    : error;
}

/**
 * Which create door a post goes through. A hidden-name post has its own
 * (migration 0191), which stamps the choice in the same transaction as the
 * insert. It is keyed, so a retry can never post the same words twice, once
 * named and once not.
 */
export function createPostRpc(
  fields: SocialPostFields,
  tagHandles: readonly string[] | undefined,
  idempotent: boolean,
): "create_social_post_hidden_name" | "create_social_post_idempotent" | "create_social_post" {
  refuseHiddenNameTags(fields, tagHandles);
  if (!fields.nameHidden) return idempotent ? "create_social_post_idempotent" : "create_social_post";
  if (!idempotent) throw new SocialPostStoreError("INVALID_POST", "Post request key is not valid.");
  return "create_social_post_hidden_name";
}

/**
 * Refuse photo tags on a hidden-name post. The tagged person's inbox shows the
 * author's handle, so a tag would undo the choice.
 */
export function refuseHiddenNameTags(fields: SocialPostFields, tagHandles: readonly string[] | undefined): void {
  if (fields.nameHidden && (tagHandles?.length ?? 0) > 0) {
    throw new SocialPostStoreError("INVALID_POST", HIDDEN_NAME_NO_TAGS_MESSAGE);
  }
}
