"use client";

import Link from "next/link";
import { keepPlanAtHeaderSignIn } from "@/lib/planHeaderSignIn";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { signInPageHref, signInPageHrefFromLocation } from "@/lib/arrivalWelcome";

/**
 * Shared sign-in navigation link that preserves the live URL query string on
 * click without causing SSR/hydration mismatches or full-page reloads.
 */
export default function SignInNavLink({
  fallbackPath,
  className,
  ariaLabel,
  onPress,
  children,
}: {
  fallbackPath: string | null;
  className?: string;
  ariaLabel?: string;
  onPress?: () => void;
  children: ReactNode;
}) {
  const router = useRouter();
  const safeFallback = fallbackPath && fallbackPath.startsWith("/") ? fallbackPath : "/";
  const href = fallbackPath ? signInPageHref(fallbackPath) : "/login";

  const refreshHref = (event: { currentTarget: HTMLAnchorElement }) => {
    event.currentTarget.href = signInPageHrefFromLocation(window.location, safeFallback);
  };

  return (
    <Link<string>
      prefetch={false}
      href={href}
      className={className}
      aria-label={ariaLabel}
      onClick={(event) => {
        onPress?.();
        refreshHref(event);
      }}
      onContextMenu={refreshHref}
      onNavigate={(event) => {
        onPress?.();
        event.preventDefault();
        keepPlanAtHeaderSignIn(fallbackPath);
        router.push<string>(signInPageHrefFromLocation(window.location, safeFallback));
      }}
    >
      {children}
    </Link>
  );
}
