"use client";

import { useState } from "react";

import { DELETED_USER_LABEL, isDeletedUserHandle } from "@/lib/deletedUser";
import { handleMonogram } from "@/lib/messageTimeline";
import { useMessageOnline } from "@/lib/messageOnlineClient";
import "./messageOnline.css";

/**
 * The face beside a handle on a messaging surface.
 *
 * A photograph when the row carries one, and a first letter on the house panel
 * when it does not. The letter is drawn from whatever is PRINTED beside the face
 * (`label`: the display name when the row shows one, the handle otherwise), so
 * the two always agree. A photograph that fails to load falls back to the letter
 * rather than to a broken image glyph. The failure is remembered BY URL, so a
 * later, working URL is simply tried: no effect has to reset anything.
 *
 * The face is decorative. An online dot carries its own accessible name.
 */
export default function MessageAvatar({
  handle,
  avatarUrl,
  label,
  size = 44,
  onlineStatus = false,
}: {
  handle: string;
  avatarUrl?: string | null;
  /** The name printed beside the face, when it is not the handle. */
  label?: string | null;
  size?: number;
  onlineStatus?: boolean;
}): React.JSX.Element {
  const online = useMessageOnline().online.includes(handle) && onlineStatus;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const deleted = isDeletedUserHandle(handle);
  const showPhoto = !deleted && Boolean(avatarUrl) && failedUrl !== avatarUrl;
  return (
    <span className="messageAvatarWrap">
      <span
        className="messageAvatar"
        style={{ "--message-avatar-size": `${size}px` } as React.CSSProperties}
        aria-hidden="true"
      >
        {showPhoto && avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- owned avatar path
          <img
            src={avatarUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailedUrl(avatarUrl)}
          />
        ) : (
          handleMonogram(deleted ? DELETED_USER_LABEL : label?.trim() || handle)
        )}
      </span>
      {online ? <span className="messageOnlineDot" role="img" aria-label={`${label?.trim() || handle} is online`} /> : null}
    </span>
  );
}
