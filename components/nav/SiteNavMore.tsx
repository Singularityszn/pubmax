"use client";

import { useAuth } from "@/components/auth/authContext";
import { useClientReady } from "@/lib/useClientReady";

import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ICON_SIZE } from "@/lib/iconScale";
import { Ellipsis } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

import {
  momentHref,
  navPathMatches,
  returnToFromLocation,
} from "@/components/nav/navigationModel";
import { useCommandPalette } from "@/components/command/CommandPaletteProvider";
import { themeSwitchLabel, toggleThemeChoice, useThemeChoice } from "@/lib/useThemeChoice";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { usePublicWallContent } from "@/lib/usePublicWallContent";
import { FOCUS_TRAP_EXEMPT_ATTRIBUTE } from "@/lib/useFocusTrap";

const SITE_NAV_MORE_LINKS: readonly SiteNavMoreLinkItem[] = [
  { href: "/wall", label: "Photos", description: "Pints, pubs and London in photos" },
  { href: "/near", label: "Near", description: "Find priced pubs close to you" },
  { href: "/guides", label: "Guides", description: "Pub of the week, short guides and famous pubs" },
  { href: "/historic", label: "Historic", description: "Read the stories behind old pubs" },
  {
    href: "/spoons-value",
    label: "Spoons",
    description: "Every UK Wetherspoon ranked by what a tenner buys",
  },
  { href: "/pal", label: "Pal", description: "Ask for a pub that fits tonight" },
  { href: "/business", label: "For pubs", description: "Run a pub? Get more people in" },
];

/** The More links as menu items, each a fresh copy. */
export function siteNavMoreItems(): SiteNavMoreItem[] {
  return SITE_NAV_MORE_LINKS.map((link) => ({ ...link }));
}

type SiteNavMoreLinkItem = {
  href: Route;
  label: string;
  description: string;
  /** Path prefixes that mark this item current (defaults to href). */
  match?: readonly string[];
  id?: never;
  onSelect?: never;
};

type SiteNavMoreActionItem = {
  id: string;
  label: string;
  description: string;
  onSelect: () => void | Promise<void>;
  href?: never;
};

export type SiteNavMoreItem =
  | SiteNavMoreLinkItem
  | SiteNavMoreActionItem;

type SiteNavMoreProps = {
  items?: readonly SiteNavMoreItem[];
  label?: string;
  ariaLabel?: string;
  className?: string;
  includeUtilities?: boolean;
};

type MenuCoords = { top: number; right: number; maxHeight: number };

const MENU_VIEWPORT_GUTTER = 8;

export default function SiteNavMore({
  items = SITE_NAV_MORE_LINKS,
  label = "More",
  ariaLabel = "More pages",
  className,
  includeUtilities = false,
}: SiteNavMoreProps = {}): React.JSX.Element {
  const { user } = useAuth();
  const ready = useClientReady();
  const native = includeUtilities && (!ready || typeof HTMLElement.prototype.showPopover === "function");
  const anchored = native && (!ready || window.CSS?.supports("top", "anchor(bottom)"));
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const theme = useThemeChoice();
  const { open: openPalette } = useCommandPalette();
  const utilities: SiteNavMoreItem[] = includeUtilities ? [
    { href: momentHref(ready ? returnToFromLocation(window.location, pathname) : pathname), label: "Share a Moment", description: "Share a photo or update" },
    { id: "search", label: "Search", description: "Find a page or action", onSelect: openPalette },
    { id: "theme", label: ready ? themeSwitchLabel(theme) : "Theme", description: "Change the appearance on this device", onSelect: toggleThemeChoice },
  ] : [];
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const pendingFocusRef = useRef<"first" | "last" | null>(null);
  const [open, setOpen] = useState(false);
  const [openGeneration, setOpenGeneration] = useState(0);
  const hasPhotos = usePublicWallContent(
    open && items.some((item) => item.href === "/wall"),
    openGeneration,
  );
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const syncPopover = useCallback((visible: boolean) => {
    if (visible) setOpenGeneration((value) => value + 1);
    else pendingFocusRef.current = null;
    setOpen(visible);
  }, []);

  // A native toggle can finish before React attaches its listener.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (native && menu && typeof menu.showPopover === "function" && menu.matches(":popover-open")) syncPopover(true);
  }, [native, syncPopover]);

  const close = useCallback(() => {
    if (native) menuRef.current?.hidePopover();
    pendingFocusRef.current = null;
    setOpen(false);
  }, [native]);
  useDismissOnEscape(open, () => {
    close();
    buttonRef.current?.focus();
  }, menuRef);

  const measure = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const top = rect.bottom + MENU_VIEWPORT_GUTTER;
    setCoords({
      top,
      right: Math.max(MENU_VIEWPORT_GUTTER, window.innerWidth - rect.right),
      maxHeight: Math.max(0, window.innerHeight - top - MENU_VIEWPORT_GUTTER),
    });
  }, []);

  useLayoutEffect(() => {
    if (open && !anchored) measure();
  }, [open, anchored, measure]);

  const focusPendingItem = useCallback(() => {
    if (!pendingFocusRef.current) return;
    // `beforetoggle` opens the state before the browser shows the menu.
    if (native && !menuRef.current?.matches(":popover-open")) return;
    const focusableItems = itemRefs.current.filter(Boolean) as HTMLElement[];
    const target =
      pendingFocusRef.current === "last"
        ? focusableItems[focusableItems.length - 1]
        : focusableItems[0];
    pendingFocusRef.current = null;
    target?.focus();
  }, [native]);

  useLayoutEffect(() => {
    if (open && (anchored || coords)) focusPendingItem();
  }, [anchored, coords, focusPendingItem, open]);

  useEffect(() => {
    if (!open || anchored) return;
    function onPointerDown(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (buttonRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onReposition() {
      measure();
    }
    if (!native) document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onReposition);
    // Capture scroll from any ancestor so fixed coords stay aligned.
    window.addEventListener("scroll", onReposition, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, anchored, measure, native]);

  function onMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    const focusableItems = itemRefs.current.filter(Boolean) as HTMLElement[];
    if (!focusableItems.length) return;
    const current = document.activeElement;
    const index = focusableItems.findIndex((el) => el === current);

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = index < 0 ? 0 : (index + 1) % focusableItems.length;
      focusableItems[next]?.focus();
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        index < 0
          ? focusableItems.length - 1
          : (index - 1 + focusableItems.length) % focusableItems.length;
      focusableItems[next]?.focus();
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusableItems[0]?.focus();
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusableItems[focusableItems.length - 1]?.focus();
    }
  }

  function openFromTrigger(target: "first" | "last") {
    pendingFocusRef.current = target;
    if (native && !menuRef.current?.matches(":popover-open")) menuRef.current?.showPopover();
    if (open && (anchored || coords)) {
      const focusableItems = itemRefs.current.filter(Boolean) as HTMLElement[];
      const item =
        target === "last"
          ? focusableItems[focusableItems.length - 1]
          : focusableItems[0];
      pendingFocusRef.current = null;
      item?.focus();
      return;
    }
    if (native) return;
    if (!open) setOpenGeneration((value) => value + 1);
    setOpen(true);
  }

  function onTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    openFromTrigger(event.key === "ArrowUp" ? "last" : "first");
  }

  const menuStyle: CSSProperties | undefined = open && coords
    ? {
        top: coords.top,
        right: coords.right,
        maxWidth: `calc(100vw - ${coords.right + MENU_VIEWPORT_GUTTER}px)`,
        maxHeight: `max(0px, calc(${coords.maxHeight}px - var(--chrome-bottom-clearance, 0px)))`,
      }
    : undefined;

  const menu = native || (open && coords) ? (
    <div
      {...{ [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" }}
      ref={menuRef}
      className="siteNavMoreMenu"
      popover={native ? "auto" : undefined}
      // `toggle` arrives a task late, and Escape in that gap closed the pub beneath.
      onBeforeToggle={native ? (event) => syncPopover(event.newState === "open") : undefined}
      onToggle={native ? (event) => {
        const visible = event.currentTarget.matches(":popover-open");
        setOpen(visible);
        if (visible) focusPendingItem();
      } : undefined}
      id={menuId}
      role="menu"
      aria-label={ariaLabel}
      style={menuStyle}
      onKeyDown={onMenuKeyDown}
    >
      {[...items, ...utilities]
        .filter((item) => (item.href !== "/wall" || hasPhotos) &&
          !(user && (item.href === "/messages" || item.href === "/activity" || item.href === "/help")))
        .map((item, index) => {
          const contents = (
            <>
              <span className="siteNavMoreLabel">{item.label}</span>
              <span className="siteNavMoreDescription">
                {item.description}
              </span>
            </>
          );
          if (!ready && (!item.href || item.label === "Share a Moment")) {
            return <button key={item.label} type="button" role="menuitem" disabled className="siteNavMoreItem">{contents}</button>;
          }
          if (item.href) {
            const active = navPathMatches(pathname, item.match ?? [item.href]);
            return (
              <Link<string>
                // Share a Moment's href is recomputed once the client is
                // ready; keying by it would remount the focused item and
                // drop the press it was about to take. Identity is the item.
                key={item.id ?? item.label}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                autoFocus={native && index === 0}
                href={item.href}
                role="menuitem"
                className={active ? "siteNavMoreItem isActive" : "siteNavMoreItem"}
                aria-current={active ? "page" : undefined}
                onPointerDown={(event) => {
                  if (includeUtilities && item.label === "Share a Moment") event.currentTarget.href = momentHref(returnToFromLocation(window.location, pathname));
                }}
                onContextMenu={(event) => {
                  if (includeUtilities && item.label === "Share a Moment") event.currentTarget.href = momentHref(returnToFromLocation(window.location, pathname));
                }}
                onClick={(event) => {
                  if (includeUtilities && item.label === "Share a Moment") event.currentTarget.href = momentHref(returnToFromLocation(window.location, pathname));
                  close();
                }}
                onNavigate={(event) => {
                  if (!includeUtilities || item.label !== "Share a Moment") return;
                  event.preventDefault();
                  router.push<string>(momentHref(returnToFromLocation(window.location, pathname)));
                }}
              >
                {contents}
              </Link>
            );
          }
          return (
            <button
              key={item.id}
              ref={(el) => {
                itemRefs.current[index] = el;
              }}
              type="button"
              role="menuitem"
              className="siteNavMoreItem"
              onClick={() => {
                close();
                buttonRef.current?.focus();
                void item.onSelect?.();
              }}
            >
              {contents}
            </button>
          );
      })}
    </div>
  ) : null;

  return (
    <div className={className ? `siteNavMore ${className}` : "siteNavMore"} data-early={native && !ready ? "" : undefined}>
      <button
        ref={buttonRef}
        type="button"
        disabled={!ready && !native}
        popoverTarget={native ? menuId : undefined}
        className={open ? "siteNavMoreBtn isOpen" : "siteNavMoreBtn"}
        aria-haspopup="menu"
        aria-expanded={ready ? open : undefined}
        aria-controls={menuId}
        aria-label={ariaLabel}
        onKeyDown={onTriggerKeyDown}
        onClick={() => {
          if (native) {
            pendingFocusRef.current = "first";
            return;
          }
          if (open) {
            close();
            return;
          }
          openFromTrigger("first");
        }}
      >
        <span>{label}</span>
        <Ellipsis size={ICON_SIZE.control} aria-hidden="true" className="siteNavMoreChevron" />
      </button>
      {native || !menu ? menu : createPortal(menu, document.body)}
    </div>
  );
}
