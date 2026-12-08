"use client";

import { useEffect, useEffectEvent, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import SharePintButton from "@/components/share/SharePintButton";
import { PintPriceBadge } from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Sheet } from "@/components/ui/sheet";
import { haptic } from "@/lib/nativeHaptics";
import { pintShareFrom } from "@/lib/pintShare";
import { ICON_SIZE } from "@/lib/iconScale";
import { pintPriceCapFigure } from "@/lib/pintPriceCaps";
import { PINT_ROULETTE_WALK_MINUTES, type PintRouletteSession } from "@/lib/pintRoulette";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";

const SPIN_MS = 1300;

function Reel({ names, onLand }: { names: readonly string[]; onLand: () => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const land = useEffectEvent(() => {
    if (finished.current) return;
    finished.current = true;
    if (!prefersReducedMotion()) haptic("pick-landed");
    onLand();
  });
  useEffect(() => {
    const node = strip.current;
    const row = node?.firstElementChild;
    if (!node || !(row instanceof HTMLElement) || prefersReducedMotion() || typeof node.animate !== "function") {
      land();
      return;
    }
    const animation = node.animate(
      [
        { transform: "translateY(0)", offset: 0 },
        { transform: `translateY(-${(names.length - 1) * row.offsetHeight + 5}px)`, offset: 0.84 },
        { transform: `translateY(-${(names.length - 1) * row.offsetHeight}px)`, offset: 1 },
      ],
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

/** The roulette sheet: the reel, then the pick with its price, Show me and Spin again. */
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
  useDismissOnEscape(presentation === "dialog", onClose, dialogRef, false, true);
  useFocusTrap(presentation === "dialog", dialogRef, "strict-modal");
  useEffect(() => {
    if (presentation === "dialog") dialogRef.current?.focus({ preventScroll: true });
  }, [presentation]);
  useEffect(() => {
    if (landed) showMe.current?.focus({ preventScroll: true });
  }, [landed, turn]);
  const share = landed ? pintShareFrom({
    venueId: session.pick.id, name: session.pick.name, area: session.pick.borough,
    priceGbp: session.pick.priceGbp, publisher: session.pick.publisher, observedAt: session.pick.observedAt,
  }) : null;
  const within = `${cap === null ? "" : ` at ${pintPriceCapFigure(cap)} or less`} within ${PINT_ROULETTE_WALK_MINUTES} min on foot of the middle of the map`;

  const body = (
      <div className="pintRoulette">
        {session.phase === "empty" || session.phase === "ready" ? (
          <p className="pintRouletteEmpty">No priced pint{within}. Move the map and spin again.</p>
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
                        {session.pick.walkMinutes} min walk
                      </small>
                    </span>
                    <span className="pintRouletteStamp"><PintPriceBadge priceGbp={session.pick.priceGbp} venueId={session.pick.id} /></span>
                  </>
                ) : null}
              </div>
            </div>
            <div className="pintRouletteActions">
              <Button ref={showMe} type="button" size="large" shape="pill" disabled={!landed} onClick={() => onShow(session.pick.id)}>
                Show me
              </Button>
              <Button type="button" variant="secondary" size="large" shape="pill" disabled={!landed || session.spinsLeft <= 0} onClick={onSpin}>
                Spin again
              </Button>
            </div>
            <p className="pintRouletteNote">{landed ? `One of ${session.pick.drawPoolSize} ${session.pick.drawPoolSize === 1 ? "pub" : "pubs"}. ` : ""}A priced pint{within}.</p>
            {session.spinsLeft === 0 ? <p className="pintRouletteNote">Three spins per visit.</p> : null}
            {share ? <SharePintButton share={share} /> : null}
          </>
        )}
      </div>
  );

  if (presentation === "dialog") {
    const modal = (
      <div className="pintRouletteDialogBackdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <div ref={dialogRef} className="pintRouletteDialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
          <header className="pintRouletteDialogHead">
            <h2 id={titleId}>Pint Roulette</h2>
            <IconButton aria-label="Close Pint Roulette" onClick={onClose}>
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
    <Sheet kind="roulette" title="Pint Roulette" initialSnap="half" onClose={onClose}>
      {body}
    </Sheet>
  );
}
