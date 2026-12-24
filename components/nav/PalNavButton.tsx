"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";

import { useAuth } from "@/components/auth/authContext";
import { PubPalMascot } from "@/components/pal/PubPalMascot";
import NavPendingIndicator from "@/components/nav/NavPendingIndicator";
import { useOwnPal } from "@/components/pal/useOwnPal";
import { readFirstRunCompanion, subscribeTour } from "@/lib/firstRunTour";
import { palGenomeFor, palGenomeStyle } from "@/lib/palGenome";
import { subscribePalMoments } from "@/lib/palMoments";
import type { PubPal } from "@/lib/pubPal";
import { DEFAULT_MASCOT_SPECIES, pubPalMascotSlugFor } from "@/lib/pubPalMascot";

// The Pub Pal's own door in the navigation: one round robin button, the same
// on every width and in every bar. It opens /pal. It is a door, not a tab
// (navigationModel.ts keeps the five), and it is there from the first paint.
//
// Only a person's OWN stored Pal puts its face in the button: the Pal stored on
// this device must pass the live ownership check in useOwnPal. Provider
// sign-out can retain the cache, so its owner stamp alone cannot authorise a
// portrait. A signed-out person sees the companion they chose on this device.
// Everyone else sees the Circuit Robin, which palNav.css inlines, so the door
// costs a stranger no image request. A muted Pal is shown asleep, and
// a Pal moment (lib/palMoments.ts) makes the face hop once.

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

function PalNavFace({ pal }: { pal: PubPal | null }) {
  const signedOut = !useAuth().user;
  const chosen = useSyncExternalStore(subscribeTour, () => readFirstRunCompanion(), () => null);
  if (!pal && signedOut && chosen && chosen !== DEFAULT_MASCOT_SPECIES) {
    return (
      <span className="palNavFace" aria-hidden="true">
        <PubPalMascot species={chosen} size={38} circular decorative className="palNavFaceImg" />
      </span>
    );
  }
  if (!pal) return <span className="palNavFace palNavFace--mascot" aria-hidden="true" />;
  const genome = palGenomeFor(pal.id, pal.personality);
  return (
    <span
      className="palNavFace"
      aria-hidden="true"
      data-pal-state={pal.muted ? "sleeping" : undefined}
      style={palGenomeStyle(genome) as CSSProperties}
    >
      <PubPalMascot species={pal.appearance.species} size={38} circular decorative className="palNavFaceImg" />
    </span>
  );
}

/**
 * The Pal's round door. The host places it; palNav.css owns its look. The map
 * asks for words beside the face: "short" says Pal, "full" says its own name.
 */
export function PalNavButton({ pathname, className, label }: {
  pathname: string;
  className?: string;
  label?: "short" | "full";
}) {
  const { pal, cheering } = usePalForNav();
  const active = palNavActive(pathname);
  return (
    <Link<string>
      href={PAL_NAV_HREF}
      prefetch={false}
      className={["palDoor navPendingLink", label ? "palDoor--labelled" : "", className, active ? "isActive" : "", cheering ? "isCheering" : ""].filter(Boolean).join(" ")}
      aria-label={palNavLabel(pal)}
      aria-current={active ? "page" : undefined}
      title={palNavLabel(pal)}
    >
      <PalNavFace pal={pal} />
      {label ? <span className="palNavWord">{label === "short" ? "Pal" : pal?.name ?? "Pub Pal"}</span> : null}
      <NavPendingIndicator />
    </Link>
  );
}
