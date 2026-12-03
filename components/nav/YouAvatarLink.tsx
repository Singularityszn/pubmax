"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserRound } from "lucide-react";
import { useSyncExternalStore } from "react";

import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { useViewerSession } from "@/components/auth/useViewerSession";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { profilePath } from "@/lib/appLink";
import { ICON_SIZE } from "@/lib/iconScale";

const subscribe = () => () => {};

function samePath(a: string, b: string): boolean {
  try {
    return decodeURIComponent(a).toLowerCase() === decodeURIComponent(b).toLowerCase();
  } catch {
    return a === b;
  }
}

/**
 * The phone's door to You: the person's own face, top right, on every screen.
 * `signedInOnly` leaves the slot to the sign-in control until a session exists.
 * `yieldOnOwnProfile` leaves it to the account menu (switch account, sign out)
 * once the person is already on their own page.
 */
export default function YouAvatarLink({
  className,
  signedInOnly = false,
  yieldOnOwnProfile = false,
}: {
  className?: string;
  signedInOnly?: boolean;
  yieldOnOwnProfile?: boolean;
}) {
  const pathname = usePathname() ?? "";
  const handle = useViewerHandle();
  const { signedIn } = useViewerSession();
  const viewer = useSyncExternalStore(subscribe, () => signedIn ? handle : null, () => null);
  const card = usePublicProfileCard(viewer);
  if (signedInOnly && !viewer) return null;
  if (yieldOnOwnProfile && viewer && (samePath(pathname, profilePath(viewer)) || pathname === "/u/you")) return null;
  return (
    <Link
      className={className ? `youAvatarLink ${className}` : "youAvatarLink"}
      // eslint-disable-next-line no-restricted-syntax -- a literal dynamic route needs RouteType inference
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
