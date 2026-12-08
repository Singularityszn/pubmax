"use client";

import Link from "next/link";
import { Bird } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";

import { useAuth } from "@/components/auth/authContext";
import { PubPalMascot } from "@/components/pal/PubPalMascot";
import NavPendingIndicator from "@/components/nav/NavPendingIndicator";
import { IconButton } from "@/components/ui/icon-button";
import { useOwnPal } from "@/components/pal/useOwnPal";
import { palGenomeFor, palGenomeStyle } from "@/lib/palGenome";
import { subscribePalMoments } from "@/lib/palMoments";
import type { PubPal } from "@/lib/pubPal";
import { pubPalMascotSlugFor } from "@/lib/pubPalMascot";

// The Pub Pal's own door in the navigation. It opens /pal, where a stranger
// meets a Pal and a person with one talks to it. It is a door, not a tab
// (navigationModel.ts keeps the five), and it is there from the first paint.
// By the captain's call (1 Nov 2026, launch plan decision 13) it left the
// phone dock, so it has three forms:
// - PalPillButton, the face and word "Pal", in phone navigation. MapTopBar
//   hides the visible word but keeps the Pal name in its accessible label;
// - PalTopBarButton, an icon button in the nearby list's header;
// - PalSiteNavButton, the desktop form styled by palNav.css.
//
// Only a person's OWN stored Pal puts a face on it: the Pal stored on this
// device must pass the live ownership check in useOwnPal. Provider sign-out
// can retain the cache, so its owner stamp alone cannot authorise a portrait.
// A stranger, a signed-out device, another account, or a person who
// hid their Pal from shortcuts sees a drawn bird on the icon and desktop doors
// and the Circuit Robin on the pill. palNav.css inlines that robin, so the
// door costs a stranger no image request on any page. A muted Pal is shown asleep, and a
// Pal moment (lib/palMoments.ts) makes the face hop once.

const PAL_NAV_HREF = "/pal";

/** How long the face hops after a Pal moment. */
const PAL_NAV_CHEER_MS = 1_200;

/**
 * The Pal whose face the door may show: the one stored on this device, owned
 * by the account signed in now, and not hidden.
 */
export function palForNav(pal: PubPal | null, accountId: string | null): PubPal | null {
  if (!pal || pal.hidden || !accountId || pal.ownerId !== accountId) return null;
  return pubPalMascotSlugFor(pal.appearance.species) ? pal : null;
}

/** The door's accessible name. */
export function palNavLabel(pal: PubPal | null): string {
  return pal ? `Pub Pal, ${pal.name}` : "Pub Pal";
}

/** Whether /pal is the page open now. */
export function palNavActive(pathname: string): boolean {
  return pathname === PAL_NAV_HREF || pathname.startsWith(`${PAL_NAV_HREF}/`);
}

function usePalForNav(): { pal: PubPal | null; cheering: boolean } {
  const accountId = useAuth().user?.id ?? null;
  const pal = useOwnPal();
  const [cheering, setCheering] = useState(false);
  useEffect(() => {
    let timer = 0;
    const unsubscribe = subscribePalMoments(() => {
      window.clearTimeout(timer);
      setCheering(false);
      // A new frame restarts the hop when moments land close together.
      window.requestAnimationFrame(() => setCheering(true));
      timer = window.setTimeout(() => setCheering(false), PAL_NAV_CHEER_MS);
    });
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, []);
  // Checked again against the account signed in NOW, during render, so a switch
  // never paints the last account's Pal for the frame before the read above.
  return { pal: palForNav(pal, accountId), cheering };
}

function PalNavFace({ pal, size, mascot = false }: { pal: PubPal | null; size: 32; mascot?: boolean }) {
  if (!pal) {
    if (mascot) return <span className="palNavFace palNavFace--mascot" aria-hidden="true" />;
    return (
      <span className="palNavFace palNavFace--bird" aria-hidden="true">
        <Bird size={20} />
      </span>
    );
  }
  const genome = palGenomeFor(pal.id, pal.personality);
  return (
    <span
      className="palNavFace"
      aria-hidden="true"
      data-pal-state={pal.muted ? "sleeping" : undefined}
      style={palGenomeStyle(genome) as CSSProperties}
    >
      <PubPalMascot species={pal.appearance.species} size={size} circular decorative className="palNavFaceImg" />
    </span>
  );
}

/**
 * The Pal's door as the shared icon button (components/ui/icon-button.tsx):
 * the Pal's face, or the drawn bird, in a 44px circle, with the Pal's name in
 * the accessible name.
 */
function PalIconDoor({
  pathname,
  className,
  variant,
}: {
  pathname: string;
  className: string;
  variant: "ghost" | "secondary";
}) {
  const { pal, cheering } = usePalForNav();
  const active = palNavActive(pathname);
  return (
    <IconButton
      asChild
      variant={variant}
      className={"palIconDoor " + className + (active ? " isActive" : "") + (cheering ? " isCheering" : "")}
    >
      <Link<string>
        href={PAL_NAV_HREF}
        prefetch={false}
        className="navPendingLink"
        aria-label={palNavLabel(pal)}
        aria-current={active ? "page" : undefined}
        title={palNavLabel(pal)}
      >
        <PalNavFace pal={pal} size={32} />
        <NavPendingIndicator />
      </Link>
    </IconButton>
  );
}

/** The Pal's door as an icon button, in the nearby list's header. */
export function PalTopBarButton({ pathname }: { pathname: string }) {
  return <PalIconDoor pathname={pathname} className="palTopBarDoor" variant="ghost" />;
}

/** The desktop Pal button. palNav.css owns its responsive form. */
export function PalSiteNavButton({ pathname }: { pathname: string }) {
  const { pal, cheering } = usePalForNav();
  const active = palNavActive(pathname);
  return (
    <Link<string>
      href={PAL_NAV_HREF}
      prefetch={false}
      className={"siteNavPal navPendingLink" + (active ? " isActive" : "") + (cheering ? " isCheering" : "")}
      aria-label={palNavLabel(pal)}
      aria-current={active ? "page" : undefined}
      title={palNavLabel(pal)}
    >
      <PalNavFace pal={pal} size={32} />
      <span className="siteNavPalName">{pal ? pal.name : "Pal"}</span>
      <NavPendingIndicator />
    </Link>
  );
}

/** The Pal's phone navigation door. The map top bar hides its visible word. */
export function PalPillButton({ pathname }: { pathname: string }) {
  const { pal, cheering } = usePalForNav();
  const active = palNavActive(pathname);
  return (
    <Link<string>
      href={PAL_NAV_HREF}
      prefetch={false}
      className={"palPillDoor navPendingLink" + (active ? " isActive" : "") + (cheering ? " isCheering" : "")}
      aria-label={palNavLabel(pal)}
      aria-current={active ? "page" : undefined}
    >
      <PalNavFace pal={pal} size={32} mascot />
      <span className="palPillDoorWord">Pal</span>
      <NavPendingIndicator />
    </Link>
  );
}
