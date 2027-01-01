"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import type { SocialPostDTO } from "@/lib/socialPosts";

/** Loaded on the first press of Delete post, so a feed does not carry it. */
export const DeletePostDialog = dynamic(() => import("@/components/social/DeletePostDialog"), { ssr: false });

/** The delete door beside Edit in your own list. */
export default function DeleteOwnPost({ post, onRemoved }: { post: SocialPostDTO; onRemoved: (postId: string) => void }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" className="socialEditButton" onClick={(event) => setOpener(event.currentTarget)}>Delete post</button>
      {opener ? <DeletePostDialog postId={post.id} mutationVersion={post.mutationVersion} opener={opener} onRemoved={onRemoved} onClose={() => setOpener(null)} /> : null}
    </>
  );
}
