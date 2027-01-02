"use client";

import { useEffect, useEffectEvent, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { PintPriceBadge } from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Sheet } from "@/components/ui/sheet";
import { ICON_SIZE } from "@/lib/iconScale";
import { pintPriceCapFigure } from "@/lib/pintPriceCaps";
import { PINT_ROULETTE_START, PINT_ROULETTE_WALK_MINUTES, type PintRouletteSession } from "@/lib/pintRoulette";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import { useDialogEntry } from "@/lib/useDialogEntry";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";

const SPIN_MS = 1300;

function Reel({ names, onLand }: { names: readonly string[]; onLand: () => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const land = useEffectEvent(onLand);
  useEffect(() => {
    const node = strip.current;
    const row = node?.firstElementChild;
    if (!node || !(row instanceof HTMLElement) || prefersReducedMotion() || typeof node.animate !== "function") {
      land();
      return;
    }
    const animation = node.animate(
      [{ transform: "translateY(0)" }, { transform: `translateY(-${(names.length - 1) * row.offsetHeight}px)` }],
      { duration: SPIN_MS, easing: "cubic-bezier(.12, .8, .2, 1)", fill: "forwards" },
    );
    animation.onfinish = () => land();
    return () => animation.cancel();
  }, [names]);
  return (
    <div className="pintRouletteReel" aria-hidden="true">
      <div ref={strip}>
        {names.map((name, index) => <p key={index}>{name}</p>)}
      </div>
    </div>
  );
}

/** The roulette sheet: the reel, then the pick with its price, Show me and Pick another. */
export default function PintRouletteSheet({
  presentation = "sheet",
  session,
  reel,
  cap,
  onSpin,
  onLand,
  onShow,
  onClose,
}: {
  presentation?: "sheet" | "dialog";
  session: PintRouletteSession;
  reel: readonly string[];
  cap: number | null;
  onSpin: () => void;
  onLand: () => void;
  onShow: (venueId: string) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const showMe = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const landed = session.phase === "landed";
  const turn = session.phase === "landed" || session.phase === "spinning" ? session.turn : 0;
  const shown = useRef<string | null>(null);
  // The pub opens after the sheet's entry is gone, so Back and then Forward still reach the pub.
  const leave = useDialogEntry(true, () => { if (shown.current) onShow(shown.current); else onClose(); });
  useDismissOnEscape(presentation === "dialog", leave, dialogRef, false, true);
  useFocusTrap(presentation === "dialog", dialogRef, "strict-modal");
  useEffect(() => {
    if (presentation === "dialog") dialogRef.current?.focus({ preventScroll: true });
  }, [presentation]);
  useEffect(() => {
    if (landed) showMe.current?.focus({ preventScroll: true });
  }, [landed, turn]);
  const within = `${cap === null ? "" : ` at ${pintPriceCapFigure(cap)} or less`} within ${PINT_ROULETTE_WALK_MINUTES} minutes’ walk`;

  const body = (
      <div className="pintRoulette">
        {session.phase === "empty" || session.phase === "ready" ? (
          <p className="pintRouletteEmpty">No pint price{within} of the map centre. Move the map and try again.</p>
        ) : (
          <>
            <div className="pintRouletteStage" data-landed={landed ? "" : undefined}>
              {session.phase === "spinning" ? <Reel key={turn} names={reel} onLand={onLand} /> : null}
              <div className="pintRouletteResult" aria-live="polite">
                {landed ? (
                  <>
                    <span className="pintRouletteName">
                      <strong>{session.pick.name}</strong>
                      <small>
                        {session.pick.borough ? `${session.pick.borough} · ` : ""}
                        {session.pick.walkMinutes} min walk from map centre
                      </small>
                    </span>
                    <PintPriceBadge priceGbp={session.pick.priceGbp} venueId={session.pick.id} place={session.pick} />
                  </>
                ) : null}
              </div>
            </div>
            <div className="pintRouletteActions">
              <Button ref={showMe} type="button" size="large" shape="pill" disabled={!landed} onClick={() => { shown.current = session.pick.id; leave(); }}>
                Show me
              </Button>
              <Button type="button" variant="secondary" size="large" shape="pill" disabled={!landed || session.spinsLeft <= 0} onClick={onSpin}>
                Pick another
              </Button>
            </div>
            <p className="pintRouletteNote">
              {landed ? session.pick.drawPoolSize > 1
                ? `One of ${session.pick.drawPoolSize} pubs`
                : session.pick.poolSize === 1 ? "The only pub" : "The only other pub"
                : "Looking for a pub"} with a pint price{within}.
            </p>
            {landed && session.spinsLeft === 0 ? <p className="pintRouletteNote">{PINT_ROULETTE_START.spinsLeft} picks per visit.</p> : null}
          </>
        )}
      </div>
  );

  if (presentation === "dialog") {
    const modal = (
      <div className="pintRouletteDialogBackdrop" onClick={(event) => { if (event.target === event.currentTarget) leave(); }}>
        <div ref={dialogRef} className="pintRouletteDialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
          <header className="pintRouletteDialogHead">
            <h2 id={titleId}>Random pub</h2>
            <IconButton aria-label="Close" onClick={leave}>
              <X size={ICON_SIZE.control} aria-hidden="true" />
            </IconButton>
          </header>
          {body}
        </div>
      </div>
    );
    return typeof document === "undefined" ? null : createPortal(modal, document.body);
  }

  return (
    <Sheet kind="roulette" title="Random pub" initialSnap="half" onClose={leave}>
      {body}
    </Sheet>
  );
}
