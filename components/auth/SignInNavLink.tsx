"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { signInPageHref, signInPageHrefFromLocation } from "@/lib/arrivalWelcome";
import { keepTabPlanForSignIn } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/**
 * Shared sign-in navigation link that preserves the live URL query string on
 * click without causing SSR/hydration mismatches or full-page reloads.
 */
export default function SignInNavLink({
  fallbackPath,
  className,
  ariaLabel,
  onPress,
  fullPage = false,
  children,
}: {
  fallbackPath: string | null;
  className?: string;
  ariaLabel?: string;
  onPress?: () => void;
  /** Load the /login page itself. An in-app move to /login opens the sign-in sheet. */
  fullPage?: boolean;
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
        keepTabPlanForSignIn(safeLocalStorage(), safeSessionStorage());
        const target = signInPageHrefFromLocation(window.location, safeFallback);
        if (fullPage) window.location.assign(target);
        else router.push<string>(target);
      }}
    >
      {children}
    </Link>
  );
}
