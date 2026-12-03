"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import { safeSocialReturnTo } from "@/lib/accountClaimReturnTo";

export default function SocialAccountGate({
  children,
  returnTo,
}: {
  children: ReactNode;
  returnTo: string;
}) {
  const { signedOut, signedIn } = useViewerSession();
  const { handle, identityResolved, identityUnavailable, retryIdentity } = useAuth();
  if (signedIn && identityResolved && handle) return children;

  const destination = encodeURIComponent(safeSocialReturnTo(returnTo) ?? "/social");
  const explore = <Link href="/map">Explore</Link>;
  let title = "Checking your account…";
  let lede: string | undefined;
  let primary;
  if (signedOut) {
    title = "Sign in to use Social";
    lede = "Choose a handle after you sign in to join in.";
    primary = <Link prefetch={false} href={`/login?mode=signin&from=${destination}`}>Sign in</Link>;
  } else if (signedIn && identityResolved) {
    title = "Create your handle";
    lede = "Choose the name people will see on Social.";
    primary = <Link href={`/u/you?returnTo=${destination}`}>Create handle</Link>;
  } else if (identityUnavailable) {
    title = "We couldn't check your account.";
    primary = <button type="button" onClick={retryIdentity}>Retry</button>;
  }

  return (
    <>
      <SiteNav active="social" showSignIn={!signedOut} />
      <Screen as="main" id="main" title={title} lede={lede} primary={primary} secondary={explore} />
    </>
  );
}
