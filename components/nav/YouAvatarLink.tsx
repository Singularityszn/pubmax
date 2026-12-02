"use client";

import Link from "next/link";
import { UserRound } from "lucide-react";
import { useSyncExternalStore } from "react";

import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { useViewerSession } from "@/components/auth/useViewerSession";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { profilePath } from "@/lib/appLink";
import { ICON_SIZE } from "@/lib/iconScale";

const subscribe = () => () => {};

/**
 * The phone's door to You: the person's own face, top right, on every screen.
 * `signedInOnly` leaves the slot to the sign-in control until a session exists.
 */
export default function YouAvatarLink({
  className,
  signedInOnly = false,
}: {
  className?: string;
  signedInOnly?: boolean;
}) {
  const handle = useViewerHandle();
  const { signedIn } = useViewerSession();
  const viewer = useSyncExternalStore(subscribe, () => signedIn ? handle : null, () => null);
  const card = usePublicProfileCard(viewer);
  if (signedInOnly && !viewer) return null;
  return (
    <Link
      className={className ? `youAvatarLink ${className}` : "youAvatarLink"}
      href={viewer ? profilePath(viewer) : "/u/you"}
      aria-label="You"
      prefetch={false}
    >
      {viewer ? (
        <HandleAvatar
          handle={viewer}
          avatarUrl={card?.avatarUrl ?? null}
          {...(card?.displayName ? { displayName: card.displayName } : {})}
          className="youAvatarLinkFace"
          size={32}
          eager
        />
      ) : <UserRound size={ICON_SIZE.large} aria-hidden="true" />}
    </Link>
  );
}
