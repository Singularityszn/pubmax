"use client";

import { UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { authedActionFetch } from "@/lib/authedFetch";
import { groupPhotoPath } from "@/lib/messageGroupThread";
import { discardBody } from "@/lib/responseBody";

export default function GroupChatAvatar({
  conversationId, generation, handle, size,
}: {
  conversationId: string;
  generation?: string;
  handle: string;
  size: number;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const [photo, setPhoto] = useState<string>();
  const address = groupPhotoPath(conversationId, generation);
  useEffect(() => {
    if (!address || !handle) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    async function load() {
      try {
        const response = await authedActionFetch(
          `${address}&handle=${encodeURIComponent(handle)}`,
          { signal: controller.signal },
          { requiresIdentity: true },
        );
        if (!response.ok) {
          discardBody(response);
          return;
        }
        const bytes = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(bytes);
        setPhoto(objectUrl);
      } catch {
        // The fallback remains visible if the private photo could not load.
      }
    }
    const observer = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer?.disconnect();
          void load();
        }, { rootMargin: "160px" })
      : null;
    if (observer && frame.current) observer.observe(frame.current);
    else void load();
    return () => {
      observer?.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [address, handle]);

  return (
    <span ref={frame} className="messageAvatar messageAvatarGroup" style={{ "--message-avatar-size": `${size}px` } as CSSProperties} aria-hidden="true">
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated bytes are available only through an object URL
        <img src={photo} alt="" onError={() => setPhoto(undefined)} />
      ) : <UsersRound size={size <= 36 ? 20 : 24} />}
    </span>
  );
}
