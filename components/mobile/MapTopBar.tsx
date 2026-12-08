"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Search, X } from "lucide-react";

import { useAuth } from "@/components/auth/authContext";
import { PalPillButton } from "@/components/nav/PalNavButton";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import { signInPageHref, signInPageHrefFromLocation } from "@/lib/arrivalWelcome";

// The phone map's top bar: search and Pal for everyone, plus sign-in for a
// stranger or Messages, activity and profile doors for a signed-in person.
// Signed-in doors load only after auth, so strangers keep the map's network.
const SignedInDoors = dynamic(() => import("./MapSignedInDoors"), { ssr: false, loading: () => null });

export default function MapTopBar({
  searchLabel,
  searchOpen,
  onSearch,
  onClear,
  children,
}: {
  searchLabel: string;
  searchOpen: boolean;
  onSearch: () => void;
  onClear?: () => void;
  /** The chip rows under the bar. */
  children: ReactNode;
}) {
  const signedIn = Boolean(useAuth().user);
  const pathname = usePathname() ?? "/map";
  const signInHref = signInPageHref(pathname);
  return (
    <div className="mapTopBar">
      <nav className="mapTopRow" aria-label="Search and account">
        <div className="mapTopSearch">
          <button type="button" className="mapTopSearchTrigger" aria-expanded={searchOpen} onClick={onSearch}>
            <Search size={20} aria-hidden="true" />
            <span>{searchLabel}</span>
            <span className="sr-only">, search the map</span>
          </button>
          {onClear ? (
            <button type="button" className="mapTopSearchClear" aria-label="Clear pub search" onClick={onClear}>
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <PalPillButton pathname={pathname} />
        {signedIn ? (
          <>
            <SignedInDoors />
            <YouAvatarLink className="mapTopAvatar" signedInOnly />
          </>
        ) : (
          <Link<string>
            href={signInHref}
            prefetch={false}
            className="mapTopSignIn"
            onClick={(event) => {
              event.currentTarget.href = signInPageHrefFromLocation(window.location, pathname);
            }}
            onContextMenu={(event) => {
              event.currentTarget.href = signInPageHrefFromLocation(window.location, pathname);
            }}
            onNavigate={(event) => {
              event.preventDefault();
              window.location.assign(signInPageHrefFromLocation(window.location, pathname));
            }}
          >
            Sign in
          </Link>
        )}
      </nav>
      {children}
    </div>
  );
}
