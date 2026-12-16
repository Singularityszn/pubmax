"use client";

import Image from "next/image";
import { useState } from "react";

import { avatarInitialFromHandle } from "@/lib/profileHandle";
import { useReconnectRecovery } from "@/lib/useReconnectRecovery";

type HandleAvatarProps = {
  handle: string;
  avatarUrl?: string | null;
  displayName?: string;
  /** Fallback letters a surface already shows beside this avatar, kept identical. */
  initials?: string;
  className?: string;
  imageClassName?: string;
  size?: number;
  /** Above the fold: fetch now rather than when the browser gets round to it. */
  eager?: boolean;
  /**
   * Inside a control with its own name, the letters are painted from
   * `data-initials` by the consumer's stylesheet, so they are not read as part
   * of the control's visible label.
   */
  decorativeInitials?: boolean;
};

/**
 * Handle-backed avatar with initials fallback on missing, hidden, or broken images.
 */
export default function HandleAvatar({
  handle,
  avatarUrl,
  displayName,
  initials,
  className,
  imageClassName,
  size = 40,
  eager = false,
  decorativeInitials = false,
}: HandleAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const initial = initials ?? avatarInitialFromHandle(handle, displayName);
  const showImage = Boolean(avatarUrl) && failedUrl !== avatarUrl;

  useReconnectRecovery(
    Boolean(avatarUrl) && failedUrl === avatarUrl,
    () => setFailedUrl(null),
  );

  if (showImage) {
    return (
      <Image
        key={avatarUrl}
        className={imageClassName ?? className}
        src={avatarUrl!}
        alt=""
        width={size}
        height={size}
        unoptimized
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : "auto"}
        onError={() => setFailedUrl(avatarUrl ?? null)}
      />
    );
  }

  // `size` is the IMAGE's box and nothing else. The initials fallback wears the
  // consumer's own class, so its stylesheet owns the circle - an inline width
  // here would beat every one of them, including the profile hero's responsive
  // clamp and the feed row's 36px.
  return (
    <span className={className} aria-hidden="true" {...(decorativeInitials ? { "data-initials": initial } : {})}>
      {decorativeInitials ? null : initial}
    </span>
  );
}
