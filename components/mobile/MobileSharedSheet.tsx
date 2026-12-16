"use client";

import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";

import { useAuth } from "@/components/auth/authContext";
import { useSpringValue } from "@/lib/useSpringValue";

import Kicker from "@/components/ui/kicker";
import SurfaceNav from "@/components/ui/surface-nav";
import { homeActionLabel } from "@/lib/surfaceStack";
import { sheetChrome, useSheetHeightDrag, type SheetHeightDrag } from "@/components/mobile/useSheetHeightDrag";
import { SheetFooterContext } from "@/components/mobile/sheetFooterContext";
import { MapSheetBrowseContext, VenueSheetExpandContext } from "@/components/mobile/mapSheetBrowseContext";
import { isNativeApp } from "@/lib/nativePlatform";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { mobileSheetFocusContained, mobileSheetIsModal } from "@/lib/mobileSheetA11y";
import { publishMapSheetClearance, releaseMapSheetClearance } from "@/lib/mapSheetClearance";
import type { MapSheetDetent, MapSheetKind } from "@/lib/mobileShell";

type SharedSheetKind = MapSheetKind | "venue-list" | "roulette";

// The module that paints `.mobileSheetPortal` and `.mobileSharedSheet` owns the
// stylesheet naming them. PubMap renders this sheet itself (renderPhoneSheet)
// through a static import, while the stylesheet used to ride only the
// dynamically loaded MobileMapShell, so on a phone-width `/map?sel=` arrival
// the venue sheet mounted about 240ms in and its rules arrived with the shell
// chunk one to four seconds later: for that window the portal was
// `position: static; z-index: auto`, unstyled in document flow, and a browser
// test read its stacking as NaN (#1490). Next dedupes a global stylesheet by
// module, so the shell's own import of the same file costs nothing twice.
import "@/components/mobile/mobileMapShell.css";
import "@/components/mobile/mobileSharedSheet.css";

// Logical ownership and the retained exit presentation have separate lifetimes.
function useSheetExit({ kind, title, kicker, children, sheetRef, sheetHeight, cancelDismiss }: {
  kind: SharedSheetKind | null;
  title: string;
  kicker: string | undefined;
  children: React.ReactNode;
  sheetRef: React.RefObject<HTMLElement | null>;
  sheetHeight: number;
  cancelDismiss: () => void;
}) {
  const pathname = usePathname();
  const { user, accountRevision } = useAuth();
  const owner = `${pathname ?? ""}:${user?.id ?? "signed-out"}:${accountRevision}`;
  type Exit = {
    owner: string;
    kind: SharedSheetKind;
    title: string;
    kicker: string | undefined;
    children: React.ReactNode;
  };
  const [exit, setExit] = useState<Exit | null>(null);
  const { value: exitHeight, stop, jumpTo, animateTo } = useSpringValue(0, { response: 0.34, dampingRatio: 1 });
  const visibleExit = !kind && exit?.owner === owner ? exit : null;
  // A new logical surface or identity never inherits the old presentation.
  useEffect(() => {
    if (!exit || (!kind && exit.owner === owner)) return;
    stop();
    queueMicrotask(() => setExit((current) => current === exit ? null : current));
  }, [exit, kind, owner, stop]);
  const closeExplicitly = useCallback((destination: () => void) => {
    if (!kind || exit) return;
    cancelDismiss();
    const presentation: Exit = { owner, kind, title, kicker, children };
    const height = sheetRef.current?.getBoundingClientRect().height ?? sheetHeight;
    setExit(presentation);
    jumpTo(height);
    // Logical closure releases focus/inert ownership in this input action.
    // The independent spring may only remove its own presentation afterwards.
    destination();
    animateTo(0, {
      onRest: () => setExit((current) => current === presentation ? null : current),
    });
  }, [cancelDismiss, children, exit, animateTo, jumpTo, kind, kicker, owner, sheetHeight, sheetRef, title]);
  return { visibleExit, exitHeight, closeExplicitly };
}

function sheetPresentation(kind: SharedSheetKind, drag: SheetHeightDrag, exitHeight?: number) {
  const { sheetSnap, sheetHeight, dragging, settling, entering } = drag;
  const side = kind === "venue" ? "right" : kind === "planner" ? "left" : "contextual";
  const style: React.CSSProperties = {
    maxHeight: `${Math.max(0, exitHeight ?? sheetHeight)}px`,
    // Phone snaps change real geometry so the footer stays at the visible
    // bottom at peek, half, and full. Fence that layout work to this sheet and
    // drop compositor hints as soon as the spring rests.
    willChange: dragging || settling || exitHeight != null ? "max-height" : "auto",
  };

  return {
    style,
    "data-sheet-motion": dragging ? "dragging" : settling ? "settling" : entering ? "entering" : "idle",
    className: `mapDrawer mobileSharedSheet ${side} open sheet-${sheetSnap}${dragging ? " sheet-dragging" : ""}${settling ? " sheet-settling" : ""}${entering ? " sheet-entering" : ""}`,
  };
}

function sheetCloseLabel({ backLabel, homeTitle, closeLabel, kind, title }: {
  backLabel: string | null;
  homeTitle: string;
  closeLabel: string | undefined;
  kind: SharedSheetKind | null;
  title: string;
}): string {
  if (backLabel) return homeActionLabel(homeTitle);
  if (closeLabel != null) return closeLabel;
  if (kind === "venue") return "Close venue detail";
  if (kind === "planner") return "Close planner";
  return `Close ${title}`;
}

/**
 * The mobile bottom sheet, rebuilt as a bottom-anchored flex column:
 *
 *   header (auto) / body (flex-1, min-height:0, overflow-auto) / footer (auto)
 *
 * The CONTAINER height is content-driven with `max-height: <snap cap>` (CSS,
 * mobileMapShell.css), so the sheet's rendered height is min(natural content,
 * cap): short content HUGS (no void) and tall content caps and scrolls inside
 * the body while header + footer stay pinned. `useSheetHeightDrag` measures
 * header and footer chrome for the snap caps, without measuring body content.
 * There is no translateY snap panel. Bottom clearance follows `.mobileSheetPortal` in
 * mobileMapShell.css, keeping a visible tab bar outside the scrollport.
 * A drag grows/shrinks the box height directly
 * (useSheetHeightDrag writes an inline max-height in px); a release settles to a
 * snap cap. The footer slot holds the venue command bar (portaled in via
 * SheetFooterContext); contextual + planner sheets have no footer.
 */
export default function MobileSharedSheet({
  kind,
  title,
  kicker,
  initialSnap = "half",
  requestedSnap,
  surface = "solid",
  mapInteractive = false,
  onClose,
  onDismiss = onClose,
  closeLabel,
  backLabel = null,
  onBack,
  homeTitle = "the map",
  onInterruptReveal,
  venueRevealSettleSequence = 0,
  returnFocus,
  children,
}: {
  kind: SharedSheetKind | null;
  title: string;
  /** The small line above the title, for a sheet whose title asks one question. */
  kicker?: string;
  initialSnap?: MapSheetDetent;
  requestedSnap?: MapSheetDetent;
  surface?: "glass" | "solid";
  mapInteractive?: boolean;
  /** Home: leave every open sheet and return to the map. */
  onClose: () => void;
  /** Gesture dismiss: Back to parent when one exists, otherwise Home. */
  onDismiss?: () => void;
  closeLabel?: string;
  /**
   * Back: return to the sheet that opened this one, with the state it held.
   * Null when this sheet opened over the map, where Back and Home are the same
   * journey and the leading slot stays empty (components/ui/surface-nav.tsx).
   */
  backLabel?: string | null;
  onBack?: () => void;
  /** What the host page calls its own top level, for the Home action's name. */
  homeTitle?: string;
  /** Drop entrance classes on scroll, drag, Escape, or a second pick. */
  onInterruptReveal?: () => void;
  venueRevealSettleSequence?: number;
  returnFocus?: () => HTMLElement | null;
  children: React.ReactNode;
}) {
  const titleId = useId();
  const sheetRef = useRef<HTMLElement>(null);
  const detentRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const nativePlanner = kind === "planner" && isNativeApp();
  const plannerLauncher = useCallback(() => previousFocus.current, []);
  // Keep the launcher until the planner closes, including while peek releases the trap.
  const restoreSheetFocus = returnFocus ?? (nativePlanner ? plannerLauncher : undefined);
  const [footerEl, setFooterEl] = useState<HTMLElement | null>(null);
  const venueRevealSettleSequenceRef = useRef(venueRevealSettleSequence);
  const initialSnapRequestRef = useRef<MapSheetDetent | null>(null);
  const onDismissRef = useRef(onDismiss);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onDismissRef.current = onDismiss;
    onCloseRef.current = onClose;
  }, [onClose, onDismiss]);
  const onInterruptRevealRef = useRef(onInterruptReveal);
  useEffect(() => {
    onInterruptRevealRef.current = onInterruptReveal;
  }, [onInterruptReveal]);
  const finishDismiss = useCallback(() => {
    onDismissRef.current();
  }, []);

  const drag = useSheetHeightDrag(finishDismiss);
  const {
    sheetSnap,
    setSheetSnap,
    settleToRest,
    openAtSnap,
    cancelDismiss,
    recapToViewport,
    sheetHeight,
    entering,
    dragging,
    settling,
    onSheetDragStart,
    onSheetDragMove,
    onSheetDragEnd,
    onSheetDragCaptureLost,
    cancelDrag,
  } = drag;
  const { visibleExit, exitHeight, closeExplicitly } = useSheetExit({
    kind, title, kicker, children, sheetRef, sheetHeight, cancelDismiss,
  });
  const interruptAndSettle = useCallback(() => {
    onInterruptRevealRef.current?.();
    settleToRest();
  }, [settleToRest]);
  const interruptAndSettleRef = useRef(interruptAndSettle);
  useEffect(() => {
    interruptAndSettleRef.current = interruptAndSettle;
  }, [interruptAndSettle]);
  // A second pick settles where the host asked for it. A base pub asks for
  // peek so the map stays live for the next pin; settling it to half inerted
  // the map behind the sheet, and the third pin could not be reached.
  useEffect(() => {
    if (venueRevealSettleSequenceRef.current === venueRevealSettleSequence) return;
    venueRevealSettleSequenceRef.current = venueRevealSettleSequence;
    settleToRest(requestedSnap ?? "half");
  }, [requestedSnap, settleToRest, venueRevealSettleSequence]);
  const requestClose = useCallback(() => {
    closeExplicitly(onDismissRef.current);
  }, [closeExplicitly]);
  // Home leaves from any depth, without waiting for the presentation to rest.
  const requestHome = useCallback(() => {
    closeExplicitly(onCloseRef.current);
  }, [closeExplicitly]);
  // Escape steps back one level when there is a level to step back to, and
  // leaves for the map otherwise. It is the keyboard's Back, so it may not do
  // something the Back arrow beside it does not.
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);
  const requestCloseRef = useRef(requestClose);
  useEffect(() => { requestCloseRef.current = requestClose; }, [requestClose]);
  const requestEscape = useCallback(() => {
    const stepBack = onBackRef.current;
    if (stepBack) stepBack();
    else requestCloseRef.current();
  }, []);

  // On open: capture focus origin, reset to the requested opening snap, move
  // focus into the sheet, and wire Escape-to-close.
  //
  // Focus lands on the SHEET, not on its close button. Focusing the close
  // button put a visible focus ring on Dismiss for every reader the instant the
  // sheet opened, which is what made it the loudest object on the surface
  // (design judgement 2026-08-01, finding 2.16). The sheet itself is the
  // labelled dialog, so focusing it still moves assistive technology inside and
  // still starts the tab order at the top.
  useEffect(() => {
    if (!kind) {
      initialSnapRequestRef.current = null;
      return;
    }
    initialSnapRequestRef.current = initialSnap;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openAtSnap(initialSnap);
    const frame = requestAnimationFrame(() => {
      const sheet = sheetRef.current;
      if (sheet && !sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
    });
    const onKey = (event: KeyboardEvent) => {
      // Claim the key so useMapKeyboardShortcuts' own Escape fallback (which
      // checks event.defaultPrevented) does not also step back for the same
      // press - otherwise one Escape pops two surface-stack levels at once.
      if (event.key === "Escape") {
        event.preventDefault();
        interruptAndSettleRef.current();
        requestEscape();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelDrag();
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
      if (!restoreSheetFocus) previousFocus.current?.focus({ preventScroll: true });
    };
  }, [cancelDrag, initialSnap, kind, openAtSnap, requestEscape, restoreSheetFocus]);

  // How far the sheet's top edge sits above the viewport bottom, for chrome
  // that docks on it (the live voice bar). Layout height, not the rect: the
  // entrance slide is a transform, and the dock waits where the sheet will rest.
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const portal = sheet?.closest<HTMLElement>(".mobileSheetPortal");
    if (!kind || !sheet || !portal || typeof ResizeObserver === "undefined") return;
    const header = sheet.querySelector<HTMLElement>(".mobileSharedSheetHeader");
    const publish = () => {
      document.body.style.setProperty("--map-sheet-header-h", `${header?.offsetHeight ?? 64}px`);
      const top = portal.getBoundingClientRect().bottom - sheet.offsetHeight;
      publishMapSheetClearance(sheet, window.innerHeight - top);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(sheet);
    observer.observe(portal);
    if (header) observer.observe(header);
    return () => {
      observer.disconnect();
      releaseMapSheetClearance(sheet);
      document.body.style.removeProperty("--map-sheet-header-h");
    };
  }, [kind]);

  // Enable outer scrolling only at rest. A dismiss drag must keep the footer
  // pinned, even when the header and footer exceed the available height.
  const updateCramped = useEffectEvent(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const resting = Boolean(kind) && !dragging && !settling && !entering && !visibleExit;
    sheet.toggleAttribute(
      "data-sheet-cramped",
      resting && sheetHeight > 0 && sheetHeight + 1 < sheetChrome(sheet).chromePx,
    );
  });
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!kind || !sheet || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      recapToViewport();
      updateCramped();
    });
    const portal = sheet.closest(".mobileSheetPortal");
    if (portal) observer.observe(portal);
    for (const part of sheet.querySelectorAll(":scope > .mobileSharedSheetHeader, :scope > .mobileSharedSheetFooter")) {
      observer.observe(part);
    }
    return () => observer.disconnect();
  }, [footerEl, kind, recapToViewport]);

  useLayoutEffect(() => {
    updateCramped();
  }, [dragging, entering, footerEl, kind, settling, sheetHeight, visibleExit]);

  // PubMap/MobileMapShell can request a snap change (e.g. a content-tab tap
  // expands the venue sheet to full). Only re-applies on change.
  useEffect(() => {
    if (!kind || !requestedSnap) return;
    const initialSnapRequest = initialSnapRequestRef.current;
    initialSnapRequestRef.current = null;
    if (initialSnapRequest === requestedSnap) return;
    setSheetSnap(requestedSnap);
  }, [kind, requestedSnap, setSheetSnap]);

  // Modal focus trap at half and full: keyboard focus must not walk the inert
  // page behind an unreachable surface. Venue peek and half keep the visible map
  // tappable (mobileMapShell.css), so peek is also the tested exception to
  // trapping — enough map stays live that trapping would lie.
  //
  // The policy is "map-surface", not "strict-modal": this sheet is a map surface
  // with body-level siblings that outrank it. The primary tab bar stays reachable
  // beside it, and so does the account onboarding dialog, which portals into
  // <body> and owns its own strict-modal trap over this sheet. A strict-modal
  // policy here inerted that dialog, so a new drinker could see the signup form
  // and type nothing into it.
  const plannerMapExposed = nativePlanner && sheetSnap === "peek";
  const mapRemainsInteractive = plannerMapExposed || (mapInteractive && sheetSnap !== "full");
  const sheetModal = !mapRemainsInteractive && mobileSheetIsModal(sheetSnap);
  useFocusTrap(
    Boolean(kind) && !mapRemainsInteractive && mobileSheetFocusContained(sheetSnap),
    sheetRef,
    "map-surface",
    previousFocus,
    kind ? restoreSheetFocus : undefined,
  );

  const browseMap = useCallback(() => setSheetSnap("peek"), [setSheetSnap]);
  const expandVenue = useCallback(() => setSheetSnap("full"), [setSheetSnap]);
  useEffect(() => {
    if (plannerMapExposed) detentRef.current?.focus({ preventScroll: true });
  }, [plannerMapExposed]);

  const presented = kind ? { kind, title, kicker, children } : visibleExit;
  if (!presented || typeof document === "undefined") return null;
  // At the first level Home IS this sheet's close, so it keeps the sheet's own
  // name. Deeper down that name would be a lie: the control leaves every open
  // sheet, not this one, so it says where the reader lands instead.
  const closeButtonLabel = sheetCloseLabel({ backLabel, homeTitle, closeLabel, kind, title });

  return createPortal(
    <div
      className="mobileSheetPortal"
      data-map-interactive={mapRemainsInteractive ? "true" : undefined}
      data-sheet-kind={presented.kind}
      data-sheet-exiting={visibleExit ? "true" : undefined}
      inert={!!visibleExit}
      aria-hidden={visibleExit ? true : undefined}
      /* How deep the reader is. Present so a browser test can assert the trail
         rather than infer it from which glyph happens to be drawn. */
      data-surface-back={backLabel ?? ""}
    >
      <button
        className="mobileSheetScrim"
        aria-hidden={plannerMapExposed || undefined}
        type="button"
        tabIndex={-1}
        onClick={requestClose}
        aria-label={`Dismiss ${presented.title} backdrop`}
      />
      <section
        ref={sheetRef}
        data-surface={surface}
        {...sheetPresentation(presented.kind, drag, visibleExit ? exitHeight : undefined)}
        role={sheetModal ? "dialog" : undefined}
        // Primary navigation stays reachable outside this map surface. A
        // strict modal elsewhere owns aria-modal and withdraws those tabs.
        aria-labelledby={titleId}
        tabIndex={-1}
        onScrollCapture={interruptAndSettle}
      >
        <header
          className="mobileSharedSheetHeader sheetDragHandle"
          onPointerDown={(event) => {
            if (sheetRef.current?.hasAttribute("data-sheet-cramped")) return;
            onInterruptRevealRef.current?.();
            onSheetDragStart(event);
          }}
          onPointerMove={onSheetDragMove}
          onPointerUp={onSheetDragEnd}
          onPointerCancel={onSheetDragEnd}
          onLostPointerCapture={onSheetDragCaptureLost}
        >
          <button
            type="button"
            className="mobileSharedSheetDetent"
            ref={detentRef}
            aria-label={sheetSnap === "full" ? "Collapse sheet" : "Expand sheet"}
            onClick={() => setSheetSnap(sheetSnap === "full" ? "half" : "full")}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp") setSheetSnap("full");
              if (event.key === "ArrowDown") setSheetSnap(sheetSnap === "peek" ? "peek" : "half");
            }}
          >
            <span className="mobileSharedSheetGrab" aria-hidden="true" />
          </button>
          {/* The header grid is `44px 1fr 44px`, and the leading cell used to
              sit empty while the trailing one held the only way out. SurfaceNav
              fills both: Back on the left when a sheet opened over another
              sheet, Home on the right always. */}
          {presented.kicker ? (
            <div className="mobileSharedSheetHeading">
              <Kicker>{presented.kicker}</Kicker>
              <h2 id={titleId} tabIndex={-1}>{presented.title}</h2>
            </div>
          ) : (
            <h2 id={titleId} tabIndex={-1}>{presented.title}</h2>
          )}
          {/* No `closeRef` here on purpose. SurfaceNav is borderless and quiet
              already, so the de-box intent survives inside it, and the sheet
              focuses ITSELF on open (see the open effect above) rather than the
              Home control. Handing this a ref would put the accent ring back on
              the way out the instant a sheet opened. */}
          <SurfaceNav backLabel={backLabel} onBack={onBack} homeLabel={closeButtonLabel} onHome={requestHome} />
        </header>
        <div key={presented.kind} className="mobileSharedSheetBody" inert={plannerMapExposed}>
          <MapSheetBrowseContext.Provider value={kind === "planner" ? browseMap : null}>
            <VenueSheetExpandContext.Provider value={kind === "venue" ? expandVenue : null}>
              <SheetFooterContext.Provider value={footerEl}>{presented.children}</SheetFooterContext.Provider>
            </VenueSheetExpandContext.Provider>
          </MapSheetBrowseContext.Provider>
        </div>
        {/* Footer slot: the venue command bar portals in here (SheetFooterContext)
            so it is a real flex child BELOW the scroll body — always visible, in
            flow with the sheet during drag/snap. Empty (and CSS-collapsed) for
            contextual + planner sheets. */}
        <div className="mobileSharedSheetFooter" ref={setFooterEl} />
      </section>
    </div>,
    document.body,
  );
}
