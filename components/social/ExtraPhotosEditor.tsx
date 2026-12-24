"use client";

import { useEffect, useId, useState, type ReactNode } from "react";

import { attachPhotos } from "@/lib/attachPhotos";
import { authedActionFetch } from "@/lib/authedFetch";
import {
  SOCIAL_POST_EXTRA_SLOTS,
  SOCIAL_POST_MAX_PHOTOS,
  type SocialPostExtraPhoto,
  type SocialPostExtraSlot,
} from "@/lib/socialPostPhotos";
import type { SocialPostDTO } from "@/lib/socialPosts";

export type ExtraPhotoDraft = { key: string; file: File; altText: string };
/** A photo with the place it holds on the post, so a second try keeps it. */
export type ExtraPhotoUpload = ExtraPhotoDraft & { slot: SocialPostExtraSlot };

const PHOTO_TYPES = "image/jpeg,image/png,image/webp";

function draftKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `photo-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function inExtraSlots(drafts: readonly ExtraPhotoDraft[]): ExtraPhotoUpload[] {
  return SOCIAL_POST_EXTRA_SLOTS.flatMap((slot, index) => drafts[index] ? [{ ...drafts[index], slot }] : []);
}

/**
 * Adds photos 2 to 4 to a post that was just created, one request each.
 * Answers the photos that went up and the ones that did not, so the post is
 * never lost to a photo that failed, and the photo can be sent again.
 */
async function uploadExtraPhotos(
  postId: string,
  drafts: readonly ExtraPhotoUpload[],
): Promise<{ uploaded: SocialPostExtraPhoto[]; unsent: ExtraPhotoUpload[] }> {
  const uploaded: SocialPostExtraPhoto[] = [];
  const unsent: ExtraPhotoUpload[] = [];
  for (const draft of drafts) {
    try {
      const form = new FormData();
      await attachPhotos(form, { photo: draft.file });
      form.set("altText", draft.altText.trim());
      form.set("slot", String(draft.slot));
      const response = await authedActionFetch(`/api/social/posts/${postId}/photos`, {
        method: "POST",
        credentials: "same-origin",
        body: form,
      }, { requiresIdentity: true });
      const result = (await response.json()) as { photo?: SocialPostExtraPhoto; code?: string };
      if (result.photo) uploaded.push(result.photo);
      // A taken place is an earlier try that went up and lost its answer.
      else if (!response.ok && result.code !== "SLOT_TAKEN") unsent.push(draft);
    } catch {
      unsent.push(draft);
    }
  }
  return { uploaded, unsent };
}

export type UnsentPostPhotos = { post: SocialPostDTO; photos: ExtraPhotoUpload[] };

/** Photos 2 to 4 go up after the post exists, one request each. */
export async function withExtraPhotos(
  post: SocialPostDTO | undefined,
  photos: ExtraPhotoUpload[],
): Promise<{ post: SocialPostDTO | undefined; unsent: UnsentPostPhotos | null }> {
  if (!post || photos.length === 0) return { post, unsent: null };
  const { uploaded, unsent } = await uploadExtraPhotos(post.id, photos);
  const extraPhotos = [...(post.extraPhotos ?? []), ...uploaded].sort((a, b) => a.slot - b.slot);
  const saved = uploaded.length > 0 ? { ...post, extraPhotos } : post;
  return { post: saved, unsent: unsent.length > 0 ? { post: saved, photos: unsent } : null };
}

/**
 * The composer's fields. They hold still while they are sent. When the post
 * went up without some photos, those photos take the place of the fields.
 */
export function ComposerFields({ busy, unsent, onRetry, onLeaveOut, children }: {
  busy: boolean;
  unsent: UnsentPostPhotos | null;
  onRetry: (unsent: UnsentPostPhotos) => void;
  onLeaveOut: () => void;
  children: ReactNode;
}) {
  if (!unsent) return <div style={{ display: "contents" }} inert={busy || undefined}>{children}</div>;
  const count = unsent.photos.length;
  return (
    <div className="socialComposerFeedback" role="status">
      <p>Your post is up, but {count === 1 ? "one photo" : `${count} photos`} did not upload.</p>
      {/* A disabled button drops focus, so it holds still another way. */}
      <button type="button" autoFocus aria-disabled={busy || undefined} onClick={() => { if (!busy) onRetry(unsent); }}>
        {busy ? "Uploading…" : count === 1 ? "Retry photo" : "Retry photos"}
      </button>
      <button type="button" disabled={busy} onClick={onLeaveOut}>{count === 1 ? "Leave it out" : "Leave them out"}</button>
    </div>
  );
}

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const next = URL.createObjectURL(file);
    void Promise.resolve().then(() => setUrl(next));
    return () => URL.revokeObjectURL(next);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element -- local object URL preview.
  return url ? <img src={url} alt="" /> : null;
}

/** Up to three more photos once the first is picked, each with its own description. */
export default function ExtraPhotosEditor({
  drafts,
  onChange,
}: {
  drafts: ExtraPhotoDraft[];
  onChange: (drafts: ExtraPhotoDraft[]) => void;
}) {
  const room = SOCIAL_POST_MAX_PHOTOS - 1 - drafts.length;
  const hintId = useId();
  return (
    <div className="socialExtraPhotos">
      {drafts.length > 0 ? (
        <ol className="socialExtraPhotos__list">
          {drafts.map((draft, index) => (
            <li key={draft.key}>
              <Preview file={draft.file} />
              <label>
                Photo {index + 2} description
                <input
                  required
                  maxLength={300}
                  value={draft.altText}
                  onChange={(event) => onChange(drafts.map((item) => item.key === draft.key ? { ...item, altText: event.currentTarget.value } : item))}
                />
              </label>
              <button type="button" className="socialRemovePhoto" onClick={() => onChange(drafts.filter((item) => item.key !== draft.key))}>
                Remove photo {index + 2}
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      {room > 0 ? (
        <label className="socialPhotoPicker">
          <span className="socialPhotoCue" aria-hidden="true">+</span>
          <span>{drafts.length === 0 ? "Add more photos" : "Add another photo"}</span>
          <input
            aria-label="Add more photos"
            aria-describedby={hintId}
            type="file"
            multiple
            accept={PHOTO_TYPES}
            onChange={(event) => {
              const picked = [...(event.currentTarget.files ?? [])].slice(0, room);
              event.currentTarget.value = "";
              onChange([...drafts, ...picked.map((file) => ({ key: draftKey(), file, altText: "" }))]);
            }}
          />
        </label>
      ) : null}
      <p id={hintId} className="socialVideoHint">Up to four photos. Each is checked before your lot sees it.</p>
    </div>
  );
}
