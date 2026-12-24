import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { PhotoSlot } from "@/components/map/usePintDrops";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { readPintDropDraft, samePintDropContent, type PintDropContent, type PintDropDraft } from "@/lib/pintDropDraft";
import { safeSessionStorage } from "@/lib/safeStorage";

type ComposerContent = { content: PintDropContent; photos: readonly (PhotoSlot | null)[] };

/** A post that has no confirmed answer. It may be on the server, so the same details go under the same key. */
type UnconfirmedPost = {
  requestId: string;
  venueId: string;
  accountRevision: number;
  sent: ComposerContent;
  /** What the composer shows for it when it opens again. */
  draft: PintDropDraft;
  /** The composer that sent it is still open, with its photos. */
  inForm: boolean;
  resend: () => Promise<void>;
};

export type PintDropResend =
  | { requestId: string; send: () => Promise<void>; notice: string | null }
  | { requestId: string; send: null; notice: string | null };

function partsLine(parts: PintDropDraft["leftOut"]): string {
  return (parts ?? []).map((part) => (part === "note" ? "spoken note" : "photo")).join(" and ");
}

function isInComposer(post: UnconfirmedPost, now: ComposerContent): boolean {
  return post.inForm
    ? samePintDropContent(post.sent.content, now.content) && post.sent.photos.every((photo, slot) => photo?.file === now.photos[slot]?.file)
    : samePintDropContent(post.draft, now.content) && now.photos.every((photo) => !photo);
}

function resendFor(posts: readonly UnconfirmedPost[], venueId: string, now: ComposerContent): PintDropResend | null {
  const post = posts.find((candidate) => candidate.venueId === venueId
    && candidate.accountRevision === readProviderAccountRevision() && isInComposer(candidate, now));
  if (post) {
    const parts = post.inForm ? "" : partsLine(post.draft.leftOut);
    return { requestId: post.requestId, send: post.resend, notice: parts ? `Log it sends this post again with its ${parts}.` : null };
  }
  // The page that sent it is gone. The draft still names the key.
  const draft = readPintDropDraft(safeSessionStorage(), venueId);
  if (!draft?.failedRequestId || !samePintDropContent(draft, now.content)) return null;
  // That post is still here and did not match, so its photos were changed.
  if (posts.some(({ requestId }) => requestId === draft.failedRequestId)) return null;
  const hasPhoto = now.photos.some(Boolean);
  if (hasPhoto && !draft.leftOut?.includes("photo")) return null;
  const missing = draft.leftOut?.filter((part) => part === "note" || !hasPhoto);
  return {
    requestId: draft.failedRequestId, send: null,
    notice: missing?.length ? `The ${partsLine(missing)} from this post did not stay. Add it again, or the post goes without it.` : null,
  };
}

/** Decides whether the composer still holds a post that was sent already. An edit makes it a new post. */
export function usePintDropResend(now: ComposerContent) {
  const [posts, setPosts] = useState<readonly UnconfirmedPost[]>([]);
  const latest = useRef(now);
  useLayoutEffect(() => { latest.current = now; });

  const remember = useCallback((post: UnconfirmedPost) => {
    setPosts((current) => [post, ...current.filter(({ requestId }) => requestId !== post.requestId)]);
  }, []);
  const forget = useCallback((requestId: string) => {
    setPosts((current) => current.filter((post) => post.requestId !== requestId));
  }, []);
  /** The form was emptied, so no post is in it. */
  const leaveForm = useCallback(() => {
    setPosts((current) => current.some(({ inForm }) => inForm) ? current.map((post) => ({ ...post, inForm: false })) : current);
  }, []);
  const holds = useCallback((post: UnconfirmedPost) => isInComposer(post, latest.current), []);
  const find = (venueId: string) => resendFor(posts, venueId, now);

  return { find, ...useMemo(() => ({ remember, forget, leaveForm, holds }), [remember, forget, leaveForm, holds]) };
}
