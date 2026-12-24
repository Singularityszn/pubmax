"use client";

import Link from "next/link";

import HandlePasswordSignIn from "@/components/auth/HandlePasswordSignIn";
import PhoneSignIn from "@/components/auth/PhoneSignIn";
import { useDesktopApp } from "@/components/auth/useDesktopApp";

/**
 * Sign-in inside PubMaxx for Business. An emailed link opens in the computer's
 * browser and signs in there, and Google refuses an app window, so this window
 * offers only what finishes in it. A new account is made in the browser.
 * Everywhere else the page keeps its own form, passed as children.
 */
export default function DesktopSignIn({ disabled, redirectTo, children }: {
  disabled: boolean;
  redirectTo: string | null;
  children: React.ReactNode;
}): React.JSX.Element {
  const desktop = useDesktopApp();
  if (!desktop) return <>{children}</>;
  return (
    <div className="authOptions">
      <HandlePasswordSignIn alone disabled={disabled} redirectTo={redirectTo} />
      <PhoneSignIn disabled={disabled} redirectTo={redirectTo} />
      <Link className="loginPageQuietLink" href="/login?mode=signup" target="_blank" prefetch={false}>
        Make an account in your browser
      </Link>
    </div>
  );
}
