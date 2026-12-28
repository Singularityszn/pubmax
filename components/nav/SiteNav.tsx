"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type LucideIcon } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useNowHref, useVibesMapReturn } from "@/lib/useNowHref";

import WildNightPreviewGate, { MobileWildNightPreviewGate } from "@/components/wild/WildNightPreviewGate";
import IntentLink from "@/components/nav/IntentLink";
import { navIcon } from "@/components/nav/navIcons";
import MessagesLink from "@/components/nav/MessagesLink";
import { PalNavButton } from "@/components/nav/PalNavButton";
import NotificationBell from "@/components/nav/NotificationBell";
import SignInButton from "@/components/auth/SignInButton";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import PubmaxxWordmark from "@/components/brand/PubmaxxWordmark";
import {
  PRIMARY_NAV_ITEMS,
  navPathMatches,
  primaryNavLabel,
} from "@/components/nav/navigationModel";
import { useSocialSurfaceName } from "@/lib/useSocialFriendsLaunch";
import { FOCUS_TRAP_EXEMPT_ATTRIBUTE } from "@/lib/useFocusTrap";
import {
  preferredCityMapHref,
  readPreferredCity,
  subscribePreferredCity,
} from "@/lib/cityPreference";
import { stayOnMapRoute, useHeldMapRoute } from "@/lib/mapRouteDoor";
import { matchesMedia, subscribeMedia } from "@/lib/mediaQuery";

import { usePlanMapHref } from "@/components/nav/PlanMapNavigation";
import SignInNavLink from "@/components/auth/SignInNavLink";

// Shared app-wide top navigation, including the landing page.
//
// The mobile fix: at ≤640px the app already renders a fixed bottom tab bar
// (MobileTabBar: Nearby/Tonight/Plans/Social). Repeating the full link list
// up top there caused the old `.appNav` pill to overflow the viewport on /map.
// Mobile renders the wordmark, the Pub Pal's door, More, account controls and
// signed-in activity. It hides the full link list (siteNav.css, @media ≤640px).
// On desktop the full links + active state show. Nothing may
// horizontally overflow at 390px.
//
// No effects: usePathname() marks the active link, which keeps this clear of
// react-hooks/set-state-in-effect. `active` can also be passed explicitly by the
// host page; the pathname is the fallback so a nav always lights the right tab.

type NavKey =
  | "home"
  | "now"
  | "today"
  | "map"
  | "places"
  | "pubs"
  | "drop"
  | "out"
  | "plan"
  | "spoons"
  | "tonight"
  | "historic"
  | "feed"
  | "discover"
  | "social"
  | "crawls"
  | "profile"
  | "borough";

type NavLink = {
  key: NavKey;
  href: Route;
  label: string;
  /** Path prefixes that should mark this link active (defaults to href). */
  match: string[];
  /** The door's icon, shared with the phone dock (navIcons.ts). */
  Icon: LucideIcon;
};

// Consumer nav only. Staff moderation lives at /admin (URL + token) and is
// intentionally absent from every public nav so demos never look like an
// admin console.
const LINKS: NavLink[] = PRIMARY_NAV_ITEMS.map((item) => ({
  ...item,
  Icon: navIcon(item.key),
}));

function matchesPath(pathname: string, link: NavLink): boolean {
  return navPathMatches(pathname, link.match);
}

function primaryKeyForLegacyActive(active?: NavKey): NavKey | undefined {
  // Social is a primary tab, and its aliases light it too.
  if (active === "social" || active === "feed" || active === "discover") {
    return "social";
  }
  // Planning lives in Vibes, and Out folded into it, so they light Vibes.
  if (active === "plan" || active === "crawls" || active === "today" || active === "tonight" || active === "out") return "now";
  // Spoons lives in More, and You is the avatar, so neither lights a tab.
  if (active === "spoons" || active === "profile") return undefined;
  // The city picker is a setting reached from the map's chip, not a door.
  if (active === "places") return undefined;
  // Borough pages are data/discovery, not Social. There is no primary tab for
  // them, so they light nothing on the desktop nav rather than wrongly lighting
  // Social (the mobile tab bar already excludes /borough from its match set).
  if (active === "borough" || active === "home") return undefined;
  if (active === "pubs" || active === "historic") return undefined;
  return active;
}

/**
 * The right-hand action island offers navigation utilities and account controls.
 * The bell and messages appear only for signed-in visitors.
 */
function SiteNavActions({ className = "siteNavActions", showSignIn }: {
  className?: string;
  showSignIn: boolean;
}) {
  const pathname = usePathname() ?? "";
  const signInRoutes = ["/map", "/tonight", "/plan", "/social", "/pal"];
  const signInRoute = signInRoutes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
  const showSignInFallback = signInRoute && pathname !== "/pal/chat";

  return (
    <div className={className}>
      <WildNightPreviewGate />
      {/* The 1:1 messaging inbox (E4) and the notification bell (story 34).
          Both are signed-in only: a stranger has no inbox and no activity, so
          the components render nothing until a session exists. */}
      <SiteNavInboxControls />
      <PalNavButton pathname={pathname} label="full" />
      {/* Compact host: a single "Sign in" disclosure below the width where
          the two full provider buttons genuinely fit (auth.css ≥1680px), so
          they can never crowd the link row into clipped fragments. */}
      {showSignIn ? (
        <>
          <SignInButton compact />
          {showSignInFallback ? (
            <SignInNavLink
              fallbackPath={pathname || null}
              className="authCompactTrigger siteNavSignInFallback"
            >
              Sign in
            </SignInNavLink>
          ) : null}
        </>
      ) : null}
      {/* A phone opens You from the face, as no bar carries a You tab. A
          wider screen keeps the account menu, whose trigger is the face. On
          the person's own page the account menu takes the slot back. */}
      <YouAvatarLink className="siteNavYouAvatar" signedInOnly yieldOnOwnProfile />
    </div>
  );
}

export function SiteNavInboxControls({ desktopOnly = false }: { desktopOnly?: boolean }) {
  const desktop = useSyncExternalStore(subscribeDesktopLanding, isDesktopLanding, () => false);
  if (desktopOnly && !desktop) return null;
  return (
    <>
      <MessagesLink />
      <NotificationBell />
    </>
  );
}

/** The width from which each door wears its icon and a hover pill glides. */
const SITE_NAV_GLIDE_QUERY = "(min-width: 1024px) and (hover: hover) and (pointer: fine)";
const DESKTOP_LANDING_QUERY = "(min-width: 768px)";

function subscribeDesktopLanding(onChange: () => void): () => void {
  return subscribeMedia(DESKTOP_LANDING_QUERY, onChange);
}

function isDesktopLanding(): boolean {
  return matchesMedia(DESKTOP_LANDING_QUERY);
}

/**
 * Glide the hover pill to `link`. The first door the pointer meets gets the
 * pill in place, faded in rather than slid from nowhere; after that it slides
 * from door to door, the Animated Menu Bar's motion kept to the one thing a
 * reader's pointer is doing. Written straight to the element, so a hover
 * never re-renders the bar.
 */
function glideTo(row: HTMLElement, glide: HTMLElement, link: HTMLElement): void {
  const rowBox = row.getBoundingClientRect();
  const box = link.getBoundingClientRect();
  const arriving = glide.dataset.visible !== "true";
  if (arriving) glide.style.transition = "none";
  glide.style.transform = `translate(${box.left - rowBox.left}px, ${box.top - rowBox.top}px)`;
  glide.style.width = `${box.width}px`;
  glide.style.height = `${box.height}px`;
  if (arriving) {
    // Commit the jump before the fade-in, so only the fade is seen.
    void glide.offsetWidth;
    glide.style.transition = "";
  }
  glide.dataset.visible = "true";
}

export default function SiteNav({
  active,
  socialLabel,
  showSignIn = true,
}: {
  active?: NavKey;
  socialLabel?: string;
  showSignIn?: boolean;
}): React.JSX.Element {
  const floatingNavRef = useRef<HTMLElement>(null);
  const linksRef = useRef<HTMLUListElement>(null);
  const glideRef = useRef<HTMLLIElement>(null);
  const pathname = usePathname() ?? "";
  const desktopLanding = useSyncExternalStore(subscribeDesktopLanding, isDesktopLanding, () => false);
  const primaryActive = primaryKeyForLegacyActive(active);
  const contextSocialLabel = useSocialSurfaceName();
  const socialSurfaceLabel = socialLabel ?? contextSocialLabel;
  const preferredCity = useSyncExternalStore(
    subscribePreferredCity,
    readPreferredCity,
    () => null,
  );
  const vibesMap = useVibesMapReturn();
  const heldRoute = useHeldMapRoute() as Route | null;
  const mapHref = usePlanMapHref(heldRoute ?? vibesMap ?? (preferredCity ? preferredCityMapHref() : "/map"));
  const links = LINKS;
  const nowHref = useNowHref();

  // The map is full-bleed with an overflow-hidden shell, so the bar floats
  // (fixed) over it. Every other page keeps the bar in normal flow.
  // City maps live under /map/[city] — treat those as map too.
  const isMap =
    active === "map" || pathname === "/map" || pathname.startsWith("/map/");

  useLayoutEffect(() => {
    const node = floatingNavRef.current;
    const shell = node?.closest<HTMLElement>(".appShell") ?? document.documentElement;
    if (!node || !shell) return;
    const property = "--site-nav-floating-height";
    let published = "";
    let noticeTop = "";
    const root = document.documentElement;
    const sync = () => {
      const bounds = node.getBoundingClientRect();
      const height = `${Math.ceil(bounds.height)}px`;
      const top = `${Math.max(12, Math.ceil(bounds.bottom) + 12)}px`;
      if (height !== published) { published = height; shell.style.setProperty(property, published); }
      if (top !== noticeTop) { noticeTop = top; root.style.setProperty("--message-notice-top", noticeTop); }
    };
    sync();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(node);
    window.addEventListener("resize", sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", sync);
      if (root.style.getPropertyValue("--message-notice-top") === noticeTop) root.style.removeProperty("--message-notice-top");
      if (shell.style.getPropertyValue(property) === published) shell.style.removeProperty(property);
    };
  }, [isMap]);

  // Active state is the filled pill only (.siteNavLink.isActive) — same single
  // signal as the mobile tab bar. The gliding brass underline was removed so
  // desktop does not double-encode "here".
  const activeKey = links.find((link) =>
    primaryActive ? primaryActive === link.key : matchesPath(pathname, link),
  )?.key;

  return (
    <>
    <nav
      ref={floatingNavRef}
      {...(isMap ? { [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" } : {})}
      className={isMap ? "siteNavBar siteNavBarFloating" : "siteNavBar"}
      role="navigation"
      aria-label="Site navigation"
    >
      {/* Wordmark: the compact-mobile anchor + the desktop home affordance. */}
      <Link prefetch={false} href="/" className="siteNavBrand" aria-label="Open PUBMAXX landing page">
        <PubmaxxWordmark />
      </Link>

      {/* Full link list — hidden on mobile (the bottom tab bar covers it).
          From 1024px each door wears its icon beside its word, a pill glides
          to the door under the pointer, and the door you are on gives its
          icon one small clink as the page arrives (siteNav.css). Below
          1024px the row is the measured word-only row it always was. */}
      <ul
        ref={linksRef}
        className="siteNavLinks"
        onPointerOver={(event: ReactPointerEvent<HTMLUListElement>) => {
          const row = linksRef.current;
          const glide = glideRef.current;
          if (!row || !glide || event.pointerType !== "mouse") return;
          if (typeof window.matchMedia !== "function" || !window.matchMedia(SITE_NAV_GLIDE_QUERY).matches) return;
          const link = (event.target as Element).closest<HTMLElement>(".siteNavLink");
          if (link && row.contains(link)) glideTo(row, glide, link);
        }}
        onPointerLeave={() => {
          if (glideRef.current) glideRef.current.dataset.visible = "false";
        }}
      >
        {links.map((link) => {
          const isActive = link.key === activeKey;
          const label = primaryNavLabel(link, socialSurfaceLabel);
          const { Icon } = link;
          return (
            <li key={link.key} className="siteNavItem">
              <IntentLink
                href={link.key === "map" ? mapHref : link.key === "now" ? nowHref : link.href}
                className={isActive ? "siteNavLink isActive" : "siteNavLink"}
                aria-current={isActive ? "page" : undefined}
                aria-label={label}
                onNavigate={(event) => { if (link.key === "map" && stayOnMapRoute()) event.preventDefault(); }}
              >
                <Icon className="siteNavIcon" size={16} aria-hidden="true" />
                {label}
              </IntentLink>
            </li>
          );
        })}
        <li ref={glideRef} className="siteNavGlide" aria-hidden="true" data-visible="false" />
      </ul>

      {pathname === "/" && desktopLanding ? null : <SiteNavActions showSignIn={showSignIn} />}
      <span data-site-nav-complete="" hidden />
    </nav>
    <MobileWildNightPreviewGate />
    </>
  );
}
