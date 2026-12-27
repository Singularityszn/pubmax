import type { SocialPostDTO } from "@/lib/socialPosts";
import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";
import { postTagHandles, rebasedTagHandles } from "./composerTags";

export type Draft = {
  requestKey: string;
  body: string;
  altText: string;
  area: string;
  venueId: string | null;
  venueName: string;
  visibility: SocialPostDTO["visibility"];
  kind: SocialPostDTO["kind"];
  hashtags: string;
  tagHandles: string;
  baseTagHandles?: string;
  /** The author's own score for the picked pub. Absent on drafts saved before scores. */
  rating?: number | null;
  /** Readers see "a PUBMAXXER". New posts only; absent on older drafts. */
  nameHidden?: boolean;
};

export function narrowerAudience(a: Draft["visibility"], b: Draft["visibility"]) {
  if (a === "private" || b === "private") return "private";
  return a === "friends" || b === "friends" ? "friends" : "public";
}

export function initialDraft(post?: SocialPostDTO): Draft {
  return {
    requestKey:
      globalThis.crypto?.randomUUID?.() ??
      `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    body: post?.body ?? "",
    altText: post?.photo?.altText ?? "",
    area: post?.area ?? "",
    venueId: post?.venueId ?? null,
    venueName: post?.venueName ?? "",
    visibility: post?.visibility ?? "friends",
    kind: post?.kind ?? "standard",
    hashtags: post?.hashtags.join(" ") ?? "",
    tagHandles: postTagHandles(post),
    baseTagHandles: postTagHandles(post),
    rating: null,
    nameHidden: false,
  };
}

export function draftHasChanges(
  draft: Draft,
  post: SocialPostDTO | undefined,
  photo: File | null,
  removePhoto: boolean,
  video: File | null,
): boolean {
  return Boolean(
    photo ||
      video ||
      removePhoto ||
      draft.body !== (post?.body ?? "") ||
      draft.altText !== (post?.photo?.altText ?? "") ||
      draft.area !== (post?.area ?? "") ||
      draft.venueId !== (post?.venueId ?? null) ||
      draft.venueName !== (post?.venueName ?? "") ||
      draft.visibility !== (post?.visibility ?? "friends") ||
      draft.kind !== (post?.kind ?? "standard") ||
      draft.hashtags !== (post?.hashtags.join(" ") ?? "") ||
      draft.tagHandles !== postTagHandles(post) ||
      (draft.rating ?? null) !== null ||
      draft.nameHidden === true
  );
}

export function restoreDraft(key: string, post?: SocialPostDTO) {
  const initial = initialDraft(post);
  try {
    const saved = safeStorageGet(safeLocalStorage(), key);
    if (saved) {
      const { baseMutationVersion, ...restored } = JSON.parse(saved) as Partial<Draft> & {
        commentPolicy?: unknown; baseMutationVersion?: number;
      };
      delete restored.commentPolicy;
      const draft = { ...initial, ...restored };
      const stale = Boolean(post && post.mutationVersion !== baseMutationVersion);
      if (post) {
        draft.tagHandles = rebasedTagHandles({ ...draft, baseTagHandles: restored.baseTagHandles }, post);
        draft.baseTagHandles = postTagHandles(post);
        if (stale) draft.visibility = narrowerAudience(draft.visibility, post.visibility);
      }
      return { draft, conflict: stale ? { baseMutationVersion } : null };
    }
  } catch {
    // Storage can be unavailable or contain a malformed draft.
  }
  return { draft: initial, conflict: null };
}
