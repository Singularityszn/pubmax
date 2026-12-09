"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  resolveSheetHeightSnap,
  SHEET_ENTRANCE_MS,
  sheetSnapCaps,
  type SheetSnap,
} from "@/lib/sheetSnap";
import { isTextEntryElement, readSoftKeyboardOpen, serverSoftKeyboardOpen, subscribeSoftKeyboard } from "@/lib/softKeyboard";
import { useSpringValue } from "@/lib/useSpringValue";

// Drag gesture for the bottom-anchored portal sheet. Pointer travel controls
// presented height one-to-one. Release velocity selects a projected snap and
// hands the same velocity into an interruptible spring.

const SHEET_GESTURE_MAX_WIDTH = 640;
const HANDLE_DRAG_THRESHOLD_PX = 6;
const RUBBERBAND_CONSTANT = 0.55;
const RELEASE_PAUSE_MS = 66;
const VELOCITY_SMOOTHING = 0.55;
const MOMENTUM_VELOCITY_THRESHOLD = 0.5;

export interface SheetHeightDrag {
  sheetSnap: SheetSnap;
  setSheetSnap: (snap: SheetSnap) => void;
  settleToRest: (snap?: SheetSnap) => void;
  openAtSnap: (snap: SheetSnap) => void;
  requestDismiss: (presentedHeight?: number) => void;
  /** Retire a pending gesture dismissal when another close action takes ownership. */
  cancelDismiss: () => void;
  recapToViewport: () => void;
  sheetHeight: number;
  dragging: boolean;
  settling: boolean;
  /** True for the entrance animation's own duration — see openAtSnap. */
  entering: boolean;
  onSheetDragStart: (event: React.PointerEvent<HTMLElement>) => void;
  onSheetDragMove: (event: React.PointerEvent<HTMLElement>) => void;
  onSheetDragEnd: (event: React.PointerEvent<HTMLElement>) => void;
  onSheetDragCaptureLost: (event: React.PointerEvent<HTMLElement>) => void;
  cancelDrag: () => void;
}

function rubberband(overshoot: number, dimension: number): number {
  if (dimension <= 0) return 0;
  return (
    (overshoot * dimension * RUBBERBAND_CONSTANT) /
    (dimension + RUBBERBAND_CONSTANT * overshoot)
  );
}

// These minimum heights can exceed the available cap. MobileSharedSheet owns
// the cramped fallback when the header and footer cannot fit together.
export function sheetChrome(sheet: HTMLElement | null | undefined): {
  chromePx: number;
  barsPx: number | null;
  leadPx: number;
} {
  const body = sheet?.querySelector<HTMLElement>(":scope > .mobileSharedSheetBody");
  const footer = sheet?.querySelector<HTMLElement>(":scope > .mobileSharedSheetFooter");
  if (!sheet || !body) return { chromePx: 0, barsPx: null, leadPx: 0 };
  const { paddingTop, paddingBottom } = getComputedStyle(body);
  const own = getComputedStyle(sheet);
  // The sheet's own padding is the home-indicator inset, and it cannot shrink.
  let bars = sheet.offsetHeight - sheet.clientHeight + (Number.parseFloat(own.paddingTop) || 0) + (Number.parseFloat(own.paddingBottom) || 0);
  for (const child of sheet.children) {
    if (child !== body) bars += (child as HTMLElement).offsetHeight;
  }
  let leadPx = 0;
  for (const lead of body.querySelectorAll<HTMLElement>("[data-sheet-lead]")) leadPx += lead.offsetHeight;
  return {
    chromePx: bars + Number.parseFloat(paddingTop) + Number.parseFloat(paddingBottom),
    barsPx: footer && footer.offsetHeight > 0 ? bars : null,
    leadPx,
  };
}

function presentHeight(raw: number, fullCap: number): number {
  const capped =
    raw > fullCap
      ? fullCap + rubberband(raw - fullCap, fullCap)
      : raw;
  return Math.max(0, capped);
}

export function useSheetHeightDrag(onDismiss: () => void): SheetHeightDrag {
  const keyboardOpen = useSyncExternalStore(subscribeSoftKeyboard, readSoftKeyboardOpen, serverSoftKeyboardOpen);
  const [sheetSnap, storeRestingSnap] = useState<SheetSnap>("half");
  const sheetSnapRef = useRef<SheetSnap>("half");
  const setRestingSnap = useCallback((snap: SheetSnap) => {
    sheetSnapRef.current = snap;
    storeRestingSnap(snap);
  }, []);
  const [dragging, setDragging] = useState(false);
  const [entering, setEntering] = useState(false);
  const enteringTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDismissRef = useRef(onDismiss);
  const dismissingRef = useRef(false);
  const hasOpenedRef = useRef(false);
  const {
    value: sheetHeight,
    running: settling,
    animateTo,
    jumpTo,
    stop,
  } = useSpringValue(0, { response: 0.34, dampingRatio: 1 });
  const dragRef = useRef<{
    pointerId: number;
    captureTarget: HTMLElement;
    viewportHeight: number;
    startClientY: number;
    startHeight: number;
    startSnap: SheetSnap;
    lastY: number;
    lastTime: number;
    velocity: number;
    active: boolean;
  } | null>(null);

  const cancelDrag = useCallback(() => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (drag?.captureTarget.hasPointerCapture(drag.pointerId)) {
      drag.captureTarget.releasePointerCapture(drag.pointerId);
    }
  }, []);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  const gestureEnabled = useCallback(
    () =>
      typeof window !== "undefined" &&
      window.innerWidth <= SHEET_GESTURE_MAX_WIDTH,
    [],
  );

  const capsForViewport = useCallback(() => {
    const viewport = typeof window === "undefined" ? 0 : window.innerHeight;
    const portal = typeof document === "undefined" ? null : document.querySelector(".mobileSheetPortal");
    const portalStyle = portal ? getComputedStyle(portal) : null;
    const dock = portalStyle && !readSoftKeyboardOpen() ? Number.parseFloat(portalStyle.bottom) || 0 : 0;
    // The portal's top padding is --sheet-top-reserve, the band a live voice bar keeps.
    const topReserve = portalStyle ? Number.parseFloat(portalStyle.paddingTop) || 0 : 0;
    const { chromePx, barsPx, leadPx } = sheetChrome(portal?.querySelector<HTMLElement>(".mobileSharedSheet"));
    const caps = sheetSnapCaps(viewport, dock, chromePx, topReserve, leadPx);
    return barsPx === null ? caps : { ...caps, peek: Math.min(barsPx, caps.full) };
  }, []);

  // Both of these SPRING the height, so the entrance's transform stands down
  // first: a sheet sliding up while its box grows is two travels at once.
  const setSheetSnap = useCallback(
    (snap: SheetSnap) => {
      dismissingRef.current = false;
      setRestingSnap(snap);
      setEntering(false);
      animateTo(capsForViewport()[snap], { dampingRatio: 1 });
    },
    [animateTo, capsForViewport, setRestingSnap],
  );

  const settleToRest = useCallback((requestedSnap?: SheetSnap) => {
    if (dismissingRef.current && requestedSnap === undefined) return;
    const targetSnap = requestedSnap ?? sheetSnapRef.current;
    dismissingRef.current = false;
    setRestingSnap(targetSnap);
    setEntering(false);
    stop();
    animateTo(capsForViewport()[targetSnap], { dampingRatio: 1 });
  }, [animateTo, capsForViewport, setRestingSnap, stop]);

  // THE ENTRANCE MOVES THE SHEET, NEVER THE LAYOUT.
  //
  // This sheet is bottom-anchored and its box height IS its presentation, so
  // springing that height from ~0 to the snap cap moved every pixel of content
  // inside it and Chrome scored the whole travel as layout shift: measured on
  // the audit's phone rig, a `/map?sel=` arrival recorded CLS 0.31, of which the
  // entrance alone was 0.07 and the rest was the sheet growing again when the
  // venue panel's chunk landed. Only transform and opacity are exempt from that
  // score, so the entrance is now a transform (`.sheet-entering` in
  // components/mobile/mobileMapShell.css) and the height is set AT ONCE: the
  // sheet is laid out at its resting snap on its first painted frame, which is
  // an insertion rather than a move, and slides up from below the fold.
  //
  // Everything else here still owns the height: a drag tracks the finger 1:1
  // and a release springs to the resolved snap, both of which carry recent
  // input and are excluded from CLS by construction.
  const openAtSnap = useCallback(
    (snap: SheetSnap) => {
      hasOpenedRef.current = true;
      dismissingRef.current = false;
      setRestingSnap(snap);
      stop();
      jumpTo(capsForViewport()[snap]);
      setEntering(true);
      if (enteringTimer.current) clearTimeout(enteringTimer.current);
      enteringTimer.current = setTimeout(
        () => setEntering(false),
        SHEET_ENTRANCE_MS,
      );
    },
    [capsForViewport, jumpTo, setRestingSnap, stop],
  );

  useEffect(() => () => {
    if (enteringTimer.current) clearTimeout(enteringTimer.current);
  }, []);

  // THE VIEWPORT CAN SHRINK UNDER AN OPEN SHEET, AND THE SHEET FOLLOWS IT.
  //
  // The resting height is a px value (openAtSnap jumps to it, for the CLS
  // reasons above) applied inline, so it outranks the `dvh` caps in the
  // stylesheet and does not move when the layout viewport does. iOS Safari
  // and Android Chrome never shrink the layout viewport for the keyboard, so
  // the web never saw it. The Android WebView inside the Capacitor shell DOES:
  // the OS resizes the WebView by the keyboard's height, `window.innerHeight`
  // drops by about 235px on a Pixel 7, and a full sheet still 711px tall was
  // pushed 237px above the top edge with its header and the field being typed
  // into (docs/proof/mobile-app-design/android-emu-pixel7/composer/). A resize
  // is nobody's gesture, so the height JUMPS to the new cap rather than
  // springing, and the field that holds focus is brought back into its
  // scroller the way the browser does for the document itself.
  const sheetHeightRef = useRef(sheetHeight);
  useEffect(() => {
    sheetHeightRef.current = sheetHeight;
  }, [sheetHeight]);
  // The sheet's own header and footer can grow too (the venue command bar lands
  // after the sheet opens), so MobileSharedSheet calls this when they resize.
  const recapToViewport = useCallback(() => {
    if (!hasOpenedRef.current || dragRef.current?.active || dismissingRef.current) return;
    const cap = capsForViewport()[sheetSnapRef.current];
    if (Math.abs(cap - sheetHeightRef.current) < 1) return;
    stop();
    jumpTo(cap);
    const focused = document.activeElement;
    if (focused && isTextEntryElement(focused)) {
      window.requestAnimationFrame(() => {
        if (document.activeElement === focused) {
          focused.scrollIntoView({ block: "nearest" });
        }
      });
    }
  }, [capsForViewport, jumpTo, stop]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.addEventListener("resize", recapToViewport);
    // The keyboard can withdraw the dock after the viewport resize event.
    // Re-cap after that React commit too, using the portal's actual clearance.
    recapToViewport();
    return () => window.removeEventListener("resize", recapToViewport);
  }, [keyboardOpen, recapToViewport]);

  const dismissWithVelocity = useCallback(
    (velocityPxPerMillisecond: number, presentedHeight?: number) => {
      dismissingRef.current = true;
      if (presentedHeight !== undefined) {
        jumpTo(Math.max(0, presentedHeight));
      }
      animateTo(0, {
        velocity: velocityPxPerMillisecond * 1000,
        dampingRatio:
          Math.abs(velocityPxPerMillisecond) >= MOMENTUM_VELOCITY_THRESHOLD
            ? 0.8
            : 1,
        onRest: () => {
          setRestingSnap("half");
          onDismissRef.current();
        },
      });
    },
    [animateTo, jumpTo, setRestingSnap],
  );

  const cancelDismiss = useCallback(() => {
    if (!dismissingRef.current) return;
    dismissingRef.current = false;
    // stop clears the spring's onRest callback without requesting another snap.
    stop();
  }, [stop]);

  const requestDismiss = useCallback(
    (presentedHeight?: number) => {
      dismissWithVelocity(0, presentedHeight);
    },
    [dismissWithVelocity],
  );

  const onSheetDragStart = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (!gestureEnabled() || dragRef.current) return;
      const target = event.target as HTMLElement;
      const control = target.closest<HTMLElement>("button, a, input, textarea, select");
      if (control && !control.classList.contains("mobileSharedSheetDetent")) return;
      const drawer = (
        event.currentTarget as HTMLElement
      ).closest<HTMLElement>(".mapDrawer");
      if (!drawer) return;

      if (!control) {
        dismissingRef.current = false;
        setEntering(false);
      }
      const startHeight = drawer.getBoundingClientRect().height;
      dragRef.current = {
        pointerId: event.pointerId,
        captureTarget: control ?? event.currentTarget,
        viewportHeight: window.innerHeight,
        startClientY: event.clientY,
        startHeight,
        startSnap: sheetSnap,
        lastY: event.clientY,
        lastTime: performance.now(),
        velocity: 0,
        active: !control,
      };
      if (control) {
        // Keep a short tap on the button. A drag transfers capture to the header.
        control.setPointerCapture(event.pointerId);
        return;
      }
      jumpTo(startHeight);
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    },
    [gestureEnabled, jumpTo, sheetSnap],
  );

  const onSheetDragMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!drag.active) {
        if (Math.abs(event.clientY - drag.startClientY) < HANDLE_DRAG_THRESHOLD_PX) return;
        const drawer = event.currentTarget.closest<HTMLElement>(".mapDrawer");
        if (!drawer) return;
        drag.startHeight = drawer.getBoundingClientRect().height;
        drag.startSnap = sheetSnapRef.current;
        drag.viewportHeight = window.innerHeight;
        drag.active = true;
        dismissingRef.current = false;
        setEntering(false);
        drag.captureTarget = event.currentTarget;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }
      event.preventDefault();
      event.stopPropagation();

      const now = performance.now();
      const deltaMilliseconds = now - drag.lastTime;
      if (deltaMilliseconds > 0) {
        const instantVelocity =
          (drag.lastY - event.clientY) / deltaMilliseconds;
        drag.velocity =
          drag.velocity * (1 - VELOCITY_SMOOTHING) +
          instantVelocity * VELOCITY_SMOOTHING;
      }
      drag.lastY = event.clientY;
      drag.lastTime = now;

      const raw =
        drag.startHeight + (drag.startClientY - event.clientY);
      jumpTo(presentHeight(raw, capsForViewport().full));
    },
    [capsForViewport, jumpTo],
  );

  const onSheetDragEnd = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      cancelDrag();
      if (!drag.active) return;

      const raw =
        drag.startHeight + (drag.startClientY - event.clientY);
      const caps = capsForViewport();
      const releaseHeight = presentHeight(raw, caps.full);
      const paused = performance.now() - drag.lastTime > RELEASE_PAUSE_MS;
      const velocity = paused ? 0 : drag.velocity;
      const { snap, dismissed } = resolveSheetHeightSnap({
        viewportHeight: drag.viewportHeight,
        startSnap: drag.startSnap,
        startHeightPx: drag.startHeight,
        releaseHeightPx: releaseHeight,
        velocity,
        caps,
      });

      if (dismissed) {
        dismissWithVelocity(velocity);
        return;
      }

      setRestingSnap(snap);
      animateTo(caps[snap], {
        velocity: velocity * 1000,
        dampingRatio:
          Math.abs(velocity) >= MOMENTUM_VELOCITY_THRESHOLD ? 0.8 : 1,
      });
    },
    [animateTo, cancelDrag, capsForViewport, dismissWithVelocity, setRestingSnap],
  );

  const onSheetDragCaptureLost = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId || drag.captureTarget.hasPointerCapture(event.pointerId)) return;
      cancelDrag();
      if (drag.active) settleToRest();
    },
    [cancelDrag, settleToRest],
  );

  return {
    sheetSnap,
    setSheetSnap,
    settleToRest,
    openAtSnap,
    requestDismiss,
    cancelDismiss,
    recapToViewport,
    sheetHeight,
    dragging,
    settling,
    entering,
    onSheetDragStart,
    onSheetDragMove,
    onSheetDragEnd,
    onSheetDragCaptureLost,
    cancelDrag,
  };
}
