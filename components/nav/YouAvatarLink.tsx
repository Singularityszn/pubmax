"use client";

import Link from "next/link";
import { UserRound } from "lucide-react";
import { useSyncExternalStore } from "react";

import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { useViewerSession } from "@/components/auth/useViewerSession";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { profilePath } from "@/lib/appLink";
import { ICON_SIZE } from "@/lib/iconScale";

const subscribe = () => () => {};

export default function YouAvatarLink({ className }: { className?: string }) {
  const handle = useViewerHandle();
  const { signedIn } = useViewerSession();
  const viewer = useSyncExternalStore(subscribe, () => signedIn ? handle : null, () => null);
  return (
    <Link className={className} href={viewer ? profilePath(viewer) : "/u/you"} aria-label="You" prefetch={false}>
      {viewer ? <HandleAvatar handle={viewer} /> : <UserRound size={ICON_SIZE.large} aria-hidden="true" />}
    </Link>
  );
}
