export type PinRevealReason = "tiles" | "pins" | "idle" | "timeout";
export type BasemapNoticeOwner = "none" | "timeout" | "errors";

// The visible render can lead the compositor. Two frames confirm its paint.
export const PIN_VISIBLE_COMPOSITE_CONFIRM_FRAMES = 2;

/**
 * A NOTICE MAY NOT NAME THE READER'S HANDS. UI review 17 Sep 2026, finding 7:
 * all six of these said "Tap Retry", and `/map` is served at 1440 with a mouse,
 * where there is no tap. `docs/VOICE.md` rule 1 is to say it out loud, and the
 * imperative `docs/AGENTS.md` blesses is available: "the bare imperative `Try
 * again.` stays, because it hands the reader an action rather than a closed
 * door." So the verb is the reader's own, the gesture is nobody's, and the
 * control it points at is the `Retry` button beside these words
 * (components/PubMapCanvas.tsx) rather than a sentence about how to press it.
 *
 * The spent notices still differ word for word from the first ask, which is the
 * rule they were written under: a sentence that came back unchanged under the
 * tap reads as a button that did nothing.
 */
export const BASEMAP_RETRY_NOTICE = {
  kind: "tiles",
  message: "Map background couldn't load. Try again.",
} as const;

export const PIN_PAINT_RETRY_NOTICE = {
  kind: "pins",
  message: "Pub pins are still drawing. Try again.",
} as const;

export const VENUE_DATA_RETRY_NOTICE = {
  kind: "venues",
  message: "The pub list hasn't loaded. Try again.",
} as const;

export const PIN_PAINT_RETRY_PENDING_NOTICE = {
  kind: "pins",
  message: "Loading the pub pins…",
} as const;

export const VENUE_DATA_RETRY_PENDING_NOTICE = {
  kind: "venues",
  message: "Fetching the pub list…",
} as const;

export const PIN_PAINT_RETRY_SPENT_NOTICE = {
  kind: "pins",
  message: "The pub pins still aren't drawing. Try once more.",
} as const;

export const VENUE_DATA_RETRY_SPENT_NOTICE = {
  kind: "venues",
  message: "The pub list still hasn't loaded. Try once more.",
} as const;

export type RevealTimeoutNotice =
  | typeof BASEMAP_RETRY_NOTICE
  | typeof PIN_PAINT_RETRY_NOTICE
  | typeof VENUE_DATA_RETRY_NOTICE;

export type PinRevealNoticeKind =
  | typeof PIN_PAINT_RETRY_NOTICE.kind
  | typeof VENUE_DATA_RETRY_NOTICE.kind;

/**
 * What the owner's venue-index read has answered. THREE-WAY on purpose: the
 * read settles either way, because a refusal still owes the honest empty state
 * rather than a stuck skeleton, so a single "ready" flag answers true for a
 * list that arrived AND for one that never will.
 */
export type VenueDataOutcome = "pending" | "ready" | "failed";

/** The notice a venue-index read owes the reader once it has REFUSED. */
export function venueDataFailureNotice(retrySpent: boolean) {
  return retrySpent ? VENUE_DATA_RETRY_SPENT_NOTICE : VENUE_DATA_RETRY_NOTICE;
}

/**
 * Extra taps while a venue Retry read is live start no second fetch.
 * The live read is the outcome; a clock is not.
 */
export function venueRetryMayDispatch(inFlight: boolean): boolean {
  return !inFlight;
}

/**
 * Spent resets only when a read answers ready. Clearing failed on a
 * dispatch commit is not a read.
 */
export function venueRetrySpentAfterRead(
  previous: boolean,
  outcome: VenueDataOutcome,
): boolean {
  if (outcome === "pending") return previous;
  return outcome === "failed";
}

/** What the venues toast says once the dispatched index read has spoken. */
export function venueRetrySettleNotice(outcome: VenueDataOutcome) {
  if (outcome === "pending") return VENUE_DATA_RETRY_PENDING_NOTICE;
  if (outcome === "failed") return VENUE_DATA_RETRY_SPENT_NOTICE;
  return null;
}

/**
 * A national overview below the pub zoom gate owes no curated index. Base
 * pubs are absent until the reader zooms in, so a pending venue read is the
 * camera, not a failed list.
 */
export function overviewSkipsVenueWait(input: {
  nationalBrowse: boolean;
  zoom: number;
  minPubZoom: number;
}): boolean {
  return (
    input.nationalBrowse &&
    Number.isFinite(input.zoom) &&
    input.zoom < input.minPubZoom
  );
}

/**
 * The notice a readiness-ceiling reveal owes the reader, named after the signal
 * that actually missed. Blaming the background for a basemap that painted sends
 * the reader at a Retry that tears down a map already drawing, so a ceiling over
 * a painted basemap names the missing PUB DATA instead - and it separates the
 * two pin signals, because they have two different ways out: an unsettled
 * `pubs` source is the canvas's own to redraw, while a venue index that never
 * arrived belongs to the owner and no amount of redrawing will produce it. A
 * ceiling with everything ready owes NO notice: only the compositor
 * confirmation ran out, and the pins are on screen. An error-owned notice is
 * truthful until Retry rebuilds the map, so a timeout never overwrites it.
 */
export function revealTimeoutNotice(
  reason: PinRevealReason,
  currentOwner: BasemapNoticeOwner,
  signals: {
    basemapPainted: boolean;
    venueData: VenueDataOutcome;
    filteredVenueCount: number;
    pinsPaintable: boolean;
    /** Painted overview. Pending venue data is not a failed pub list. */
    pubsDeferredUntilZoom?: boolean;
  },
): RevealTimeoutNotice | null {
  if (reason !== "timeout" || currentOwner === "errors") return null;
  if (!signals.basemapPainted) return BASEMAP_RETRY_NOTICE;
  if (signals.pubsDeferredUntilZoom) return null;
  if (signals.venueData !== "ready") return VENUE_DATA_RETRY_NOTICE;
  // An empty filtered collection is a valid answer, not a paint failure.
  if (signals.filteredVenueCount === 0) return null;
  if (!signals.pinsPaintable) return PIN_PAINT_RETRY_NOTICE;
  return null;
}

/**
 * What a spent pin Retry says when the signal it was meant to restore is still
 * missing. Distinct copy from the first ask, because a notice that came back
 * word for word reads as a button that did nothing.
 */
export function pinRetrySpentNotice(kind: PinRevealNoticeKind) {
  return kind === "venues"
    ? VENUE_DATA_RETRY_SPENT_NOTICE
    : PIN_PAINT_RETRY_SPENT_NOTICE;
}

/**
 * What the toast says while a dispatched pin Retry is still working. Same
 * reason the spent notice differs from the first ask: the sentence that raised
 * the Retry, left unchanged under the tap, reads as a button that did nothing.
 */
export function pinRetryPendingNotice(kind: PinRevealNoticeKind) {
  return kind === "venues"
    ? VENUE_DATA_RETRY_PENDING_NOTICE
    : PIN_PAINT_RETRY_PENDING_NOTICE;
}

/**
 * Whether a basemap tile the CURRENT style has already painted counts toward
 * the pin reveal that style's scene build arms. Owner decision 15 Oct 2026: the
 * price pins arrive DURING the opening arrival flight, not after it. Measured
 * on a location-granted /map open: the scene armed the reveal after the first
 * basemap tiles had painted, the arm forgot them, and the flight that followed
 * zoomed 12 to 16, where MapLibre cancels pending tile requests until the zoom
 * stops. No fresh tile could load mid-flight, so the pins waited for the
 * flight to land and for its tiles to arrive.
 *
 * Only a paint from the style generation being armed carries: a tile from the
 * style a theme swap replaced, or from before a context loss, proves nothing
 * about this one, and a silent tile retry has already cleared the live latch.
 * Reduced motion keeps the gate it had, because its camera jumps rather than
 * flies and there is no flight to overlap.
 */
export function basemapPaintCarriesIntoReveal(input: {
  basemapPainted: boolean;
  paintedStyleGeneration: number | null;
  armedStyleGeneration: number;
  reducedMotion: boolean;
}): boolean {
  return (
    input.basemapPainted &&
    input.paintedStyleGeneration === input.armedStyleGeneration &&
    !input.reducedMotion
  );
}

/**
 * MapLibre's `cancelPendingTileRequestsWhileZooming` for a newly built map,
 * held until that map first goes idle. The default (true) drops every basemap
 * tile still in flight the moment a camera zooms past it, and the opening
 * arrival flight starts zooming as soon as the scene is built, which on a cold
 * open is before the hold view's tiles have answered. With them cancelled the
 * basemap has no frame until the flight lands, and the pins rightly wait for
 * the basemap. Keeping them lets the hold view paint (scaled) mid-flight, so
 * the pins can arrive with it. Reduced motion keeps the default: its camera
 * jumps, there is no flight to overlap, and its reveal stays as it was.
 */
export function openingCancelsPendingTiles(reducedMotion: boolean): boolean {
  return reducedMotion;
}

type PinRevealCoordinatorOptions = {
  /**
   * Un-gates the local GeoJSON pins if the basemap never reports painted tiles,
   * so the pins can never stay hidden forever. This does NOT lift the parent
   * loading chrome — the pins un-gate behind the skeleton and become visible
   * only when the chrome lifts at a real reveal (or the ready ceiling).
   */
  pinRevealTimeoutMs: number;
  /**
   * Honest upper bound for firing the reveal when a required paint signal
   * never arrives. The loading skeleton stays up until a real qualifying frame
   * or this ceiling.
   */
  readyCeilingMs: number;
  hasBasemapPainted: () => boolean;
  hasPinsPaintable: () => boolean;
  /** False lets local pins reveal on their own frame while basemap tiles load. */
  requiresBasemapPaint?: boolean;
  /** Live because a curated route can arrive after map construction. */
  preferLocalPins?: () => boolean;
  /**
   * Something over the canvas already hides the pins (the opening picture).
   * Then the gate leaves the layers shown: MapLibre drops the tiles of a
   * hidden layer's source, so showing it again lays the source out from
   * scratch, after the reveal has said the pins are up.
   */
  pinsCovered?: () => boolean;
  /**
   * Keep parent loading chrome up for one render after pin layers become
   * visible. The render that discovers source readiness was painted while
   * those layers were still hidden.
   */
  confirmVisibleFrameBeforeReveal?: boolean;
  /**
   * Animation frames to wait after the render that includes those visible
   * pins. MapLibre's render event can lead the phone compositor by a few
   * frames; two frames confirm the paint. 0 reveals on that render.
   */
  compositeConfirmFrames?: number;
  scheduleFrame: (callback: () => void) => number;
  cancelFrame: (handle: number) => void;
  setPinsVisible: (visible: boolean) => void;
  subscribeRender: (listener: () => void) => () => void;
  subscribeIdle: (listener: () => void) => () => void;
  setTimer: (callback: () => void, delayMs: number) => number;
  clearTimer: (handle: number) => void;
  canRecoverAfterTimeout?: () => boolean;
  onPaintAfterTimeout?: (generation: number) => void;
  /**
   * A local reveal went ahead of the basemap, and no tile has painted one
   * ceiling later. Stalled tile requests raise no error event, so this is the
   * only signal that owes the background Retry notice.
   */
  onBasemapStalled?: (generation: number) => void;
  onReveal?: (reason: PinRevealReason, generation: number) => void;
};

/**
 * Keeps local GeoJSON pins behind configured basemap and source paint signals,
 * then keeps parent loading chrome up until its configured visible-frame gate.
 * Every style rebuild owns one generation; callbacks from superseded styles
 * are harmless even when the browser delivers an old event late.
 *
 * Two independent clocks guard the two failure modes:
 *  - `pinRevealTimeoutMs`: a short fallback that un-gates the local pins so they
 *    never hang hidden. It does not lift the parent chrome.
 *  - `readyCeilingMs`: a longer honest upper bound that lifts the parent chrome
 *    even if a required signal never arrives. A consumer may turn that timeout
 *    into a soft retry notice (`revealTimeoutNotice`), and never into an
 *    unmounted canvas: the short fallback has already un-gated pin layers on
 *    the live style, so tearing it down here leaves a bare basemap or a
 *    "Map couldn't draw" card over pubs that were about to paint.
 */
export function createPinRevealCoordinator({
  pinRevealTimeoutMs,
  readyCeilingMs,
  hasBasemapPainted,
  hasPinsPaintable,
  requiresBasemapPaint = true,
  preferLocalPins = () => false,
  pinsCovered = () => false,
  confirmVisibleFrameBeforeReveal = false,
  compositeConfirmFrames = 0,
  scheduleFrame,
  cancelFrame,
  setPinsVisible,
  subscribeRender,
  subscribeIdle,
  setTimer,
  clearTimer,
  canRecoverAfterTimeout,
  onPaintAfterTimeout,
  onBasemapStalled,
  onReveal,
}: PinRevealCoordinatorOptions) {
  const needsBasemap = () => requiresBasemapPaint && !preferLocalPins();
  let generation = 0;
  let state:
    | "idle"
    | "gated"
    | "awaiting-visible-frame"
    | "revealed"
    | "cancelled" = "idle";
  let pinTimer: number | null = null;
  let ceilingTimer: number | null = null;
  let frameHandle: number | null = null;
  let unsubscribeRender: (() => void) | null = null;
  let unsubscribeIdle: (() => void) | null = null;

  const clearPending = () => {
    if (pinTimer !== null) clearTimer(pinTimer);
    pinTimer = null;
    if (ceilingTimer !== null) clearTimer(ceilingTimer);
    ceilingTimer = null;
    if (frameHandle !== null) cancelFrame(frameHandle);
    frameHandle = null;
    unsubscribeRender?.();
    unsubscribeRender = null;
    unsubscribeIdle?.();
    unsubscribeIdle = null;
  };

  const cancelCurrent = () => {
    if (state === "gated" || state === "awaiting-visible-frame") {
      state = "cancelled";
    }
    clearPending();
  };

  const cancel = () => {
    generation += 1;
    cancelCurrent();
  };

  const arm = (): number => {
    cancelCurrent();
    generation += 1;
    const armedGeneration = generation;
    state = "gated";
    if (!pinsCovered()) setPinsVisible(false);
    let pinsShown = false;

    const isCurrent = () => generation === armedGeneration && state === "gated";
    const showPins = () => {
      if (pinsShown) return;
      pinsShown = true;
      setPinsVisible(true);
    };
    const finishReveal = (reason: PinRevealReason) => {
      if (
        generation !== armedGeneration ||
        (state !== "gated" && state !== "awaiting-visible-frame")
      ) {
        return;
      }
      state = "revealed";
      clearPending();
      showPins();
      onReveal?.(reason, armedGeneration);
      if (reason !== "timeout") {
        if (!onBasemapStalled || hasBasemapPainted()) return;
        ceilingTimer = setTimer(() => {
          ceilingTimer = null;
          if (generation !== armedGeneration || state !== "revealed" || hasBasemapPainted()) return;
          onBasemapStalled(armedGeneration);
          watchForPaint();
        }, readyCeilingMs);
        return;
      }
      watchForPaint();
    };
    const watchForPaint = () => {
      if (!onPaintAfterTimeout) return;
      const scheduleTimeoutRecovery = () => {
        if (
          generation !== armedGeneration ||
          state !== "revealed" ||
          !hasBasemapPainted()
        ) return;
        const canRecover = canRecoverAfterTimeout?.() ?? true;
        clearPending();
        if (canRecover) onPaintAfterTimeout(armedGeneration);
      };
      unsubscribeRender = subscribeRender(scheduleTimeoutRecovery);
      unsubscribeIdle = subscribeIdle(scheduleTimeoutRecovery);
    };
    const reveal = (reason: Exclude<PinRevealReason, "timeout">) => {
      if (!isCurrent()) return;
      const localPins = preferLocalPins();
      const confirmVisibleFrame = confirmVisibleFrameBeforeReveal || localPins;
      const visibleFrames = localPins ? Math.max(PIN_VISIBLE_COMPOSITE_CONFIRM_FRAMES, compositeConfirmFrames) : compositeConfirmFrames;
      showPins();
      if (!confirmVisibleFrame) {
        finishReveal(reason);
        return;
      }
      state = "awaiting-visible-frame";
      if (pinTimer !== null) clearTimer(pinTimer);
      pinTimer = null;
      unsubscribeRender?.();
      unsubscribeRender = null;
      unsubscribeIdle?.();
      unsubscribeIdle = null;
      unsubscribeRender = subscribeRender(() => {
        if (!hasPinsPaintable()) return;
        unsubscribeRender?.();
        unsubscribeRender = null;
        const awaitFrames = (remaining: number) => {
          if (
            generation !== armedGeneration ||
            state !== "awaiting-visible-frame"
          ) {
            return;
          }
          if (remaining <= 0) {
            finishReveal(reason);
            return;
          }
          frameHandle = scheduleFrame(() => {
            frameHandle = null;
            awaitFrames(remaining - 1);
          });
        };
        awaitFrames(visibleFrames);
      });
    };
    const revealPainted = (reason: Exclude<PinRevealReason, "timeout">) => {
      if (
        !isCurrent() ||
        !hasPinsPaintable() ||
        (needsBasemap() && !hasBasemapPainted())
      ) {
        return;
      }
      reveal(reason);
    };

    unsubscribeRender = subscribeRender(() =>
      revealPainted(needsBasemap() ? "tiles" : "pins"),
    );
    unsubscribeIdle = subscribeIdle(() => revealPainted("idle"));
    // Short fallback: un-gate the local pins so they can't hang hidden. This
    // runs behind the still-present parent skeleton and never lifts the chrome.
    pinTimer = setTimer(() => {
      if (isCurrent()) showPins();
    }, pinRevealTimeoutMs);
    // Honest upper bound: lift the parent chrome if a required signal never arrives.
    ceilingTimer = setTimer(() => finishReveal("timeout"), readyCeilingMs);
    return armedGeneration;
  };

  const dispose = () => {
    cancel();
  };

  return { arm, cancel, dispose };
}
