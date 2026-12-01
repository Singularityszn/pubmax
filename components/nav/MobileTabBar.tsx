"use client";

import type { Route as NextRoute } from "next";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type CSSProperties } from "react";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { profilePath } from "@/lib/appLink";
import { useNowHref } from "@/lib/useNowHref";
import { warmNavRoute } from "@/lib/mapWarmup";
import {
  PHONE_NAV_ITEMS,
  navPathMatches,
  primaryNavLabel,
  type PrimaryNavKey,
} from "@/components/nav/navigationModel";
import { navIcon } from "@/components/nav/navIcons";
import NavPendingIndicator from "@/components/nav/NavPendingIndicator";
import type { RouteHeldFrameShape } from "@/components/nav/RouteHeldFrame";
import TabHopHeldFrame from "@/components/nav/TabHopHeldFrame";
import { useIdleTabWarm } from "@/components/nav/useIdleTabWarm";
import { socialSurfaceName } from "@/lib/socialLaunch";
import { useSocialSurfaceName } from "@/lib/useSocialFriendsLaunch";
import { requestMobileSheetDismiss } from "@/lib/mobileSheetDismiss";
import {
  preferredCityMapHref,
  readPreferredCity,
  subscribePreferredCity,
} from "@/lib/cityPreference";
import {
  readSoftKeyboardOpen,
  serverSoftKeyboardOpen,
  subscribeSoftKeyboard,
} from "@/lib/softKeyboard";
import {
  FOCUS_TRAP_EXEMPT_ATTRIBUTE,
  readStrictModalFocusTrap,
  serverStrictModalFocusTrap,
  subscribeStrictModalFocusTrap,
} from "@/lib/useFocusTrap";
import { usePlanMapHref } from "@/components/nav/PlanMapNavigation";

// Mobile-first bottom tab bar. Mounted on every route and visible only ≤640px
// (see mobileNav.css). On desktop it is display:none, leaving existing desktop
// navs untouched.
//
// Five tabs and nothing else, in the order of the loop (navigationModel):
// Explore, Tonight, Plan, Social, You (captain, 1 Nov 2026, launch plan
// decision 13). Explore is the map. Out folded into Tonight and Places is a
// setting reached from the map's city chip, so neither is a tab any more.
//
// Nothing else rides in this row. The Pub Pal's door is in the phone top bar
// (PalNavButton.tsx) and on the map edge, and compose lives where each thing
// is made: Post a moment on Social and You, Log a price on the map and the
// venue sheet, Start a plan on Plan.
//
// Social is named for its launch state. While the friends launch is rolled
// back, its accessible name is "Social preview" and the dock shows the word
// "Social" with the preview dot, because "Social preview" in a fifth of a
// 320px bar is cut short.
//
// Path active-state is pure (usePathname). Route warming starts from pointer,
// hover, touch, or focus intent, and from the scheduled idle warm below.

type Tab = {
  key: PrimaryNavKey;
  href: NextRoute;
  label: string;
  Icon: LucideIcon;
  /** The link's accessible name. The large text bucket hides the tab word
   *  (mobileNav.css), so the name must live on the link, not in that word. */
  ariaLabel: string;
  /** Path prefixes that should mark this tab active (defaults to href). */
  match?: string[];
  /** True while the tab's surface is a preview (Social before its launch). */
  preview: boolean;
};

/**
 * The outline each tab's page opens on (components/nav/RouteHeldFrame.tsx).
 * The map has none: it draws its own wait (components/map/MapLoadingSkeleton.tsx).
 */
const TAB_HELD_FRAME: Partial<Record<PrimaryNavKey, RouteHeldFrameShape>> = {
  now: "segment",
  plan: "screen",
  social: "screen",
  you: "card",
};

const warmedTabs = new Set<string>();
const subscribeHydration = () => () => {};

// Explore follows preferred city after mount, with /map as the server fallback.
// Exported for the tab contract test.
export function buildTabs(
  youHref: NextRoute = "/u/you" as NextRoute,
  mapHref: NextRoute = "/map",
  socialLabel: string = socialSurfaceName(true),
  nowHref: "/today" | "/tonight" = "/tonight",
): Tab[] {
  return PHONE_NAV_ITEMS
    .map((item) => ({
      ...item,
      ariaLabel: primaryNavLabel(item, socialLabel),
      preview: primaryNavLabel(item, socialLabel) !== item.label,
      href:
        item.key === "map"
          ? mapHref
          : item.key === "you"
            ? youHref
            : item.key === "now"
              ? nowHref
              : item.href,
      // One icon per door, shared with the desktop SiteNav (navIcons.ts).
      Icon: navIcon(item.key),
    }));
}

function isActive(pathname: string, tab: Tab): boolean {
  return navPathMatches(pathname, tab.match ?? [tab.href]);
}

/**
 * Tells the bar which tab Next is opening. A Link descendant reads the
 * transition Next owns, so a hop that fails or is replaced ends here too.
 */
function TabPendingReport({
  tabKey,
  report,
}: {
  tabKey: PrimaryNavKey;
  report: (key: PrimaryNavKey, pending: boolean) => void;
}) {
  const { pending } = useLinkStatus();
  useEffect(() => {
    report(tabKey, pending);
  }, [pending, report, tabKey]);
  return null;
}

export function shouldShowMobileTabBar(pathname: string): boolean {
  void pathname;
  return true;
}

export function MobileTabBarClearanceFallback() {
  const pathname = usePathname() ?? "";
  if (!shouldShowMobileTabBar(pathname)) return null;
  return <div className="mobileTabBarClearance" aria-hidden="true" />;
}

export default function MobileTabBar() {
  const pathname = usePathname() ?? "";
  if (!shouldShowMobileTabBar(pathname)) return null;
  return <MobileTabBarContent pathname={pathname} />;
}

function MobileTabBarContent({ pathname }: { pathname: string }) {
  const router = useRouter();
  const dock = useRef<HTMLElement>(null);
  const preferredCity = useSyncExternalStore(
    subscribePreferredCity,
    readPreferredCity,
    () => null,
  );
  const mapHref = usePlanMapHref(preferredCity ? preferredCityMapHref() : "/map");
  // A confirmed account with a canonical handle goes straight to its profile.
  // A device handle alone cannot prove that the viewer is signed in. Keep
  // signed-out and unresolved viewers on /u/you, where the account page owns
  // the session decision, while preserving the direct signed-in navigation.
  const youHandle = useViewerHandle();
  const { signedIn } = useViewerSession();
  // Auth can settle before this Suspense boundary hydrates. Match the server
  // href on hydration, then publish the live destination on the same anchor.
  // Otherwise React can retain /u/you despite Link receiving the new props.
  const youHref = useSyncExternalStore(
    subscribeHydration,
    () => signedIn && youHandle ? profilePath(youHandle) : ("/u/you" as NextRoute),
    () => "/u/you" as NextRoute,
  );
  // The bar is fixed to the LAYOUT viewport, which no phone browser shrinks for
  // the keyboard, so it floats over whatever is being typed into. lib/softKeyboard.ts
  // owns the rule (a focused text field AND a shrunken visual viewport); here it
  // only ever adds a class, and the CSS slides the bar out by transform alone so
  // the reserved body clearance never moves under the caret.
  const keyboardOpen = useSyncExternalStore(
    subscribeSoftKeyboard,
    readSoftKeyboardOpen,
    serverSoftKeyboardOpen,
  );
  const strictModalOpen = useSyncExternalStore(
    subscribeStrictModalFocusTrap,
    readStrictModalFocusTrap,
    serverStrictModalFocusTrap,
  );
  const socialLabel = useSocialSurfaceName();
  const nowHref = useNowHref();
  const tabs = useMemo(
    () => buildTabs(youHref, mapHref, socialLabel, nowHref),
    [youHref, mapHref, socialLabel, nowHref],
  );
  // Drives the gliding highlight pill (mobileNav.css). -1 (no match — e.g. a
  // route none of the tabs own) hides it via CSS rather than pinning it to a
  // wrong tab.
  const activeIndex = tabs.findIndex((tab) => isActive(pathname, tab));
  // A tap is answered on the tap. The well moves to the tab being opened while
  // its route is still on the wire, because a slow network can hold the old
  // page for seconds and a dock that has not moved reads as a missed tap.
  const [linkPendingKey, setLinkPendingKey] = useState<PrimaryNavKey | null>(null);
  const reportPending = useCallback((key: PrimaryNavKey, pending: boolean) => {
    setLinkPendingKey((current) => (pending ? key : current === key ? null : current));
  }, []);
  const [sheetNavigationKey, setSheetNavigationKey] = useState<PrimaryNavKey | null>(null);
  const [sheetNavigationPending, startSheetNavigation] = useTransition();
  const pendingKey = sheetNavigationPending && sheetNavigationKey !== null
    ? sheetNavigationKey
    : linkPendingKey;
  const pendingIndex = pendingKey ? tabs.findIndex((tab) => tab.key === pendingKey) : -1;
  const heldFrameShape = pendingKey ? TAB_HELD_FRAME[pendingKey] : undefined;
  const litIndex = pendingIndex === -1 ? activeIndex : pendingIndex;
  // With no tab lit (the Pal's own page, or a route no tab owns) the well
  // fades out at a real column, so it never slides out of the rail on its way.
  const activeColumn = litIndex === -1 ? 0 : litIndex;
  const warmTab = useCallback(
    (href: NextRoute) => {
      warmNavRoute(router, href, warmedTabs);
    },
    [router],
  );

  // Slow-network measurements live in docs/rules/perf-budgets-and-measured-findings.md.
  // The map is excluded in both directions. On /map, prefetching competes with
  // the pins. The map tab's warm requests venue data and the canvas, which
  // require intent.
  const onMap = navPathMatches(pathname, ["/map"]);
  const warmOtherTabs = useCallback(() => {
    if (!dock.current?.getClientRects().length) return;
    for (const tab of tabs) {
      if (tab.key !== "map" && !isActive(pathname, tab)) warmTab(tab.href);
    }
  }, [pathname, tabs, warmTab]);
  useIdleTabWarm(!onMap, warmOtherTabs);

  return (
    <nav
      ref={dock}
      className={"mobileTabBar" + (keyboardOpen ? " isKeyboardHidden" : "")}
      role="navigation"
      aria-label="Primary"
      {...{ [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" }}
      // Hidden from the reader means hidden from a screen reader too: a bar
      // that has slid off the bottom of the screen must not still be a tab stop
      // above the keyboard.
      aria-hidden={keyboardOpen || undefined}
      inert={keyboardOpen || strictModalOpen || undefined}
    >
      {/* --tab-count feeds the count-driven layout model in mobileNav.css:
          column width and highlight geometry all derive from it (and from
          --tab-inset), so the CSS never assumes a tab total. */}
      <ul
        className="mobileTabList"
        style={{ "--tab-count": tabs.length } as CSSProperties}
      >
        {/* Gliding active-tab highlight. A decorative li (not a nav item) so it
            can sit inside the ul without breaking the list semantics; screen
            readers skip it via aria-hidden. Position comes from --active-index
            (translateX by 100% of its own one-column width), so it only ever
            needs a transform to glide — no layout thrash. */}
        <li
          className="mobileTabHighlight"
          aria-hidden="true"
          style={
            {
              "--active-index": activeColumn,
              opacity: litIndex === -1 ? 0 : 1,
            } as CSSProperties
          }
        />
        {tabs.map((tab, index) => {
          // `active` is the page the reader is on, and is what assistive
          // technology is told. `lit` is where the well sits.
          const active = index === activeIndex;
          const lit = index === litIndex;
          const { Icon } = tab;
          return (
            <li key={tab.key} className="mobileTabItem">
              <Link
                href={tab.href}
                // The bar sits in the viewport on every page, so Next's
                // automatic prefetch fires for all five tab destinations while the
                // current page is still painting. This component already owns a
                // intent warm below replaces it. Leaving the automatic one on
                // top downloads unrelated route code before the current page is
                // useful.
                prefetch={false}
                className={"mobileTab pressable navPendingLink" + (lit ? " isActive" : "")}
                aria-label={tab.ariaLabel}
                aria-current={active ? "page" : undefined}
                onPointerDown={() => warmTab(tab.href)}
                onNavigate={(event) => {
                  setSheetNavigationKey(null);
                  if (requestMobileSheetDismiss(() => {
                    setSheetNavigationKey(tab.key);
                    startSheetNavigation(() => router.push(tab.href));
                  })) event.preventDefault();
                }}
                onMouseEnter={() => warmTab(tab.href)}
                onFocus={() => warmTab(tab.href)}
                onTouchStart={() => warmTab(tab.href)}
              >
                <span className="mobileTabIcon" aria-hidden="true">
                  <Icon
                    size={20}
                    fill="none"
                  />
                </span>
                <span className="mobileTabLabel">
                  <span className="mobileTabLabelText">{tab.label}</span>
                  {tab.preview ? <span className="mobileTabPreviewDot" aria-hidden="true" /> : null}
                </span>
                <NavPendingIndicator />
                <TabPendingReport tabKey={tab.key} report={reportPending} />
              </Link>
            </li>
          );
        })}
      </ul>
      {heldFrameShape ? <TabHopHeldFrame key={pendingKey} shape={heldFrameShape} /> : null}
    </nav>
  );
}
