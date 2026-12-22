"use client";

import { useEffect, useId, useState } from "react";

import { attachPhotos } from "@/lib/attachPhotos";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { SOCIAL_POST_EXTRA_SLOTS, SOCIAL_POST_MAX_PHOTOS, type SocialPostExtraPhoto } from "@/lib/socialPostPhotos";

export type ExtraPhotoDraft = { key: string; file: File; altText: string };

const PHOTO_TYPES = "image/jpeg,image/png,image/webp";

function draftKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `photo-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Adds photos 2 to 4 to a post that was just created, one request each.
 * Answers the photos that went up and how many did not, so the post is never
 * lost to a photo that failed.
 */
export async function uploadExtraPhotos(
  postId: string,
  drafts: readonly ExtraPhotoDraft[],
): Promise<{ uploaded: SocialPostExtraPhoto[]; failed: number }> {
  const uploaded: SocialPostExtraPhoto[] = [];
  let failed = 0;
  for (const [index, draft] of drafts.slice(0, SOCIAL_POST_EXTRA_SLOTS.length).entries()) {
    try {
      const form = new FormData();
      await attachPhotos(form, { photo: draft.file });
      form.set("altText", draft.altText.trim());
      form.set("slot", String(SOCIAL_POST_EXTRA_SLOTS[index]));
      const response = await authedActionFetch(`/api/social/posts/${postId}/photos`, {
        method: "POST",
        credentials: "same-origin",
        body: form,
      }, { requiresIdentity: true });
      if (!response.ok) {
        discardBody(response);
        failed += 1;
        continue;
      }
      const result = (await response.json()) as { photo?: SocialPostExtraPhoto };
      if (result.photo) uploaded.push(result.photo);
    } catch {
      failed += 1;
    }
  }
  return { uploaded, failed };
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
