"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { Search, X } from "lucide-react";

import { useAuth } from "@/components/auth/authContext";
import SignInNavLink from "@/components/auth/SignInNavLink";
import { PalNavButton } from "@/components/nav/PalNavButton";
import YouAvatarLink from "@/components/nav/YouAvatarLink";

// The phone map's top bar: search and Pal for everyone, plus sign-in for a
// stranger or Messages, activity and profile doors for a signed-in person.
// Signed-in doors load only after auth, so strangers keep the map's network.
const SignedInDoors = dynamic(() => import("./MapSignedInDoors"), { ssr: false, loading: () => null });

export default function MapTopBar({
  query, pints,
  searchOpen,
  onSearch,
  onClear,
  filters,
  children,
}: {
  query?: string;
  pints: boolean;
  searchOpen: boolean;
  onSearch: () => void;
  onClear?: () => void;
  filters?: ReactNode;
  children: ReactNode;
}) {
  const hint = pints ? " pubs, areas or drinks" : " pubs or areas";
  const signedIn = Boolean(useAuth().user);
  const pathname = usePathname() ?? "/map";
  return (
    <div className="mapTopBar">
      <nav className="mapTopRow" aria-label="Search and account">
        <div className="mapTopSearch">
          <button type="button" className="mapTopSearchTrigger" aria-expanded={searchOpen}
            aria-label={`${query || `Search${hint}`}, search the map`} onClick={onSearch}>
            <Search size={ICON_SIZE.inline} aria-hidden="true" />
            <span>{query || <>Search<span className="mapTopSearchHint">{hint}</span></>}</span>
          </button>
          {onClear ? (
            <button type="button" className="mapTopSearchClear" aria-label="Clear pub search" onClick={onClear}>
              <X size={ICON_SIZE.control} aria-hidden="true" />
            </button>
          ) : filters}
        </div>
        <PalNavButton pathname={pathname} label="short" />
        {signedIn ? (
          <>
            <SignedInDoors />
            <YouAvatarLink className="mapTopAvatar" signedInOnly />
          </>
        ) : (
          <SignInNavLink fallbackPath={pathname} className="mapTopSignIn">
            Sign in
          </SignInNavLink>
        )}
      </nav>
      {children}
    </div>
  );
}
