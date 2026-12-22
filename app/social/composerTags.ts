import type { SocialPostDTO } from "@/lib/socialPosts";

type TagDraft = {
  tagHandles: string;
  /** The post's tags when the draft was made. Absent on drafts saved before it. */
  baseTagHandles?: string;
};

export function postTagHandles(post?: SocialPostDTO): string {
  return (post?.tags ?? post?.photo?.tags ?? []).map((tag) => tag.handle).join(" ");
}

function handles(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((handle) => handle.replace(/^@+/, "").toLowerCase()).filter(Boolean))];
}

/** The post's own tags, with only the names the author added or took off in the draft applied. */
export function rebasedTagHandles(draft: TagDraft, post: SocialPostDTO): string {
  const current = postTagHandles(post);
  if (draft.baseTagHandles === undefined || draft.tagHandles === draft.baseTagHandles) return current;
  const base = handles(draft.baseTagHandles);
  const typed = handles(draft.tagHandles);
  const kept = handles(current).filter((handle) => typed.includes(handle) || !base.includes(handle));
  return [...new Set([...kept, ...typed.filter((handle) => !base.includes(handle))])].join(" ");
}

/** An edit that leaves the tags alone sends no list, so the server keeps every stored tag. */
export function changedTagHandles(draft: TagDraft, editedPost?: SocialPostDTO): { tagHandles?: string[] } {
  const unchanged = editedPost &&
    handles(draft.tagHandles).sort().join() === handles(postTagHandles(editedPost)).sort().join();
  return unchanged ? {} : { tagHandles: draft.tagHandles.split(/[\s,]+/).filter(Boolean) };
}
