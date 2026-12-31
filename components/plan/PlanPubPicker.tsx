"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronLeft, ChevronRight, MapPin, Minus, Plus, RefreshCw, Ticket, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";

import { PintPriceBadge } from "@/components/PriceBadge";
import type { DraftStop } from "@/components/plan/PlanComposer";
import { PlanPubPaper, PlanPubSign } from "@/components/plan/PlanPubSign";
import { crawlWalkSummary, planWalkLeg, planWalkText } from "@/components/plan/planWalkLeg";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { MeasuredLegMinutes } from "@/lib/planRouteView";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import type { TrainCrawl } from "@/lib/trainCrawl";
import { prefersReducedMotion } from "@/lib/reducedMotion";

import "./planPubPicker.css";

type PickerProps = {
  area: string;
  pubs: readonly PlanVenueOption[];
  venues: readonly PlanVenueOption[];
  measured: MeasuredLegMinutes;
  train?: TrainCrawl;
  stops: readonly DraftStop[];
  perHead?: string;
  canAdd: boolean;
  firstLocked: boolean;
  replacing?: string;
  allowPintPrices: boolean;
  onToggle: (pub: PlanVenueOption) => void;
  onRemove: (key: number) => void;
  onReorder: (from: number, to: number) => void;
  onReview: () => void;
};

function PubFace({ pub, sign, position, stop, prices }: {
  pub: PlanVenueOption;
  sign: number;
  position?: number;
  stop: number;
  prices: boolean;
}) {
  const street = pub.address?.split(",")[0] || pub.locality || pub.borough;
  return (
    <>
      <PlanPubPaper sign={sign} />
      <div className="planPick__labels">
        <span>{stop >= 0 ? <><Check size={14} /> {stop + 1}</> : position ? String(position).padStart(2, "0") : "Preview"}</span>
        {prices && (pub.listedPint
          ? <PintPriceBadge priceGbp={pub.listedPint.pence / 100} venueId={pub.id} place={pub} size="compact" />
          : <span>No price yet</span>)}
      </div>
      <PlanPubSign sign={sign} />
      <div className="planPick__name"><strong>{pub.name}</strong>{street && <small>{street}</small>}</div>
    </>
  );
}

function Route({ stops, firstLocked, onRemove, onReorder, pubs, legs }: PickerProps & {
  legs: ReturnType<typeof planWalkLeg>[];
}) {
  const first = firstLocked ? 1 : 0;
  return (
    <ol className="planPick__route" aria-label="Your stops">
      {stops.map(({ key, venueId, venueName }, i) => (
        <li key={key}>
          <span className="planPick__number">
            <PlanPubPaper sign={Math.max(0, pubs.findIndex((pub) => pub.id === venueId))} />
            {i + 1}
          </span>
          <span className="planPick__stop"><strong>{venueName}</strong><small>{i === 0 ? "Meet here" : planWalkText(legs[i - 1])}</small></span>
          {i >= first && <>
            <IconButton type="button" variant="ghost" disabled={i === first} aria-label={`Move ${venueName} up`} onClick={() => onReorder(i, i - 1)}><ArrowUp size={ICON_SIZE.control} /></IconButton>
            <IconButton type="button" variant="ghost" disabled={i === stops.length - 1} aria-label={`Move ${venueName} down`} onClick={() => onReorder(i, i + 1)}><ArrowDown size={ICON_SIZE.control} /></IconButton>
            <IconButton type="button" variant="ghost" aria-label={`Remove ${venueName}`} onClick={() => onRemove(key)}><Minus size={ICON_SIZE.control} /></IconButton>
          </>}
        </li>
      ))}
    </ol>
  );
}

function cardHint(props: PickerProps, pub: PlanVenueOption, stop: number, byId: Map<string, PlanVenueOption>) {
  if (props.firstLocked && stop === 0) return "Meet here · First stop";
  if (stop >= 0) return `Stop ${stop + 1} in your plan`;
  if (!props.canAdd) return `Your plan has all ${MAX_PLAN_STOP_COUNT} stops`;
  const previous = props.stops.at(-1);
  if (previous && !props.replacing) {
    const leg = planWalkLeg(previous, { venueId: pub.id, venueName: pub.name }, props.measured, byId, props.train);
    if (leg) return planWalkText(leg);
  }
  return props.pubs.length > 1 ? "Swipe to see another pub" : props.area;
}

function PickerDialog(props: PickerProps & { onClose: (review: boolean) => void }) {
  const { area, pubs, stops, firstLocked, canAdd, replacing, allowPintPrices, perHead, onToggle, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const stub = useRef<HTMLDivElement>(null);
  const plan = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ x: number; id: number } | null>(null);
  const dragged = useRef(false);
  const back = useRef<HTMLButtonElement>(null);
  const byId = useMemo(() => new Map(props.venues.map((venue) => [venue.id, venue])), [props.venues]);
  const legs = stops.slice(1).map((stop, i) => planWalkLeg(stops[i]!, stop, props.measured, byId, props.train));
  const walking = crawlWalkSummary(legs);
  const [position, setPosition] = useState(0);
  const [preview, setPreview] = useState(false);
  const [route, setRoute] = useState(false);
  const many = pubs.length > 1;
  const indexAt = (n: number) => ((n % pubs.length) + pubs.length) % pubs.length;
  const signAt = (i: number) => i === 0 && !allowPintPrices ? 6 : i;
  const current = indexAt(position);
  const pub = pubs[current]!;
  const stopOf = (id: string) => stops.findIndex((item) => item.venueId === id);
  const stop = stopOf(pub.id);
  const added = stop >= 0;
  const locked = firstLocked && stop === 0;
  const unavailable = added ? locked || Boolean(replacing) : !canAdd;
  const count = `${stops.length} ${stops.length === 1 ? "pub" : "pubs"}`;
  const inArea = stops.every((item) => pubs.some((option) => option.id === item.venueId));
  function move(by: number) {
    const follow = card.current?.contains(document.activeElement);
    setPosition((n) => n + by);
    if (follow) requestAnimationFrame(() => card.current?.querySelector("button")?.focus({ preventScroll: true }));
  }

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  function showPreview(show: boolean) {
    setPreview(show);
    requestAnimationFrame(() => (show ? back : plan).current?.focus());
  }

  function finish() {
    dialog.current?.close("review");
  }

  function pick() {
    if (unavailable) return;
    if (!added && card.current && !prefersReducedMotion()) {
      const target = stub.current?.offsetWidth ? stub.current : plan.current;
      if (target?.offsetWidth) {
        const from = card.current.getBoundingClientRect();
        const to = target.getBoundingClientRect();
        const x = to.left + to.width / 2 - from.left - from.width / 2;
        const y = to.top + to.height / 2 - from.top - from.height / 2;
        const copy = card.current.cloneNode(true) as HTMLElement;
        copy.inert = true;
        copy.removeAttribute("data-side");
        copy.className = "planPick__face planPick__flight";
        copy.setAttribute("aria-hidden", "true");
        Object.assign(copy.style, { top: from.top + "px", left: from.left + "px", width: from.width + "px", height: from.height + "px" });
        dialog.current?.append(copy);
        const flight = copy.animate([
          { transform: "none" },
          { transform: `translate(${x * .55}px, ${y * .55 - 42}px) rotate(10deg) scale(.7)` },
          { transform: `translate(${x}px, ${y}px) scale(${Math.min(1, to.height / from.height)})`, opacity: 0 },
        ], { duration: 420, easing: "cubic-bezier(.2,.65,.3,1)" });
        flight.onfinish = flight.oncancel = () => copy.remove();
      }
    }
    onToggle(pub);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    const dx = event.clientX - drag.current.x;
    drag.current = null;
    event.currentTarget.style.removeProperty("--drag");
    if (many && event.type === "pointerup" && Math.abs(dx) > 40) move(dx < 0 ? 1 : -1);
  }

  return (
    <dialog className="planPick" aria-label={`Pick pubs in ${area}`} ref={dialog}
      onClose={(event) => { if (!event.currentTarget.open) onClose(event.currentTarget.returnValue === "review"); }}
      onKeyDown={(event) => {
        if (!many || event.altKey || event.metaKey || event.ctrlKey || (preview && back.current?.offsetWidth)) return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          move(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}>
      <div className="planPick__panels" data-preview={preview}>
        <section className="planPick__panel planPick__browse">
          <div className="planPick__bar">
            <IconButton type="button" aria-label="Back to map and list" onClick={() => dialog.current?.close()}><ArrowLeft size={ICON_SIZE.control} /></IconButton>
            <strong><MapPin size={16} /> {area}</strong>
            <Button ref={plan} type="button" variant="ghost" onClick={() => showPreview(true)}>Plan <Ticket size={ICON_SIZE.inline} /></Button>
          </div>
          <div className="planPick__title">
            <small>{replacing ? `Replace ${replacing}` : `Pub ${current + 1} of ${pubs.length}`}</small>
            <h2>{replacing ? "Swap for this pub?" : stops.length ? <>Where to<br />next?</> : allowPintPrices ? "Where’s your first pint?" : "Where shall we start?"}</h2>
          </div>
          <div className="planPick__cards"
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              dragged.current = false;
              drag.current = { x: event.clientX, id: event.pointerId };
              (event.target as HTMLElement).setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (drag.current?.id !== event.pointerId) return;
              const dx = event.clientX - drag.current.x;
              if (Math.abs(dx) > 8) dragged.current = true;
              if (many) event.currentTarget.style.setProperty("--drag", Math.max(-145, Math.min(145, dx)) + "px");
            }}
            onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
            {(many ? [-1, 0, 1] : [0]).map((offset) => {
              const index = indexAt(position + offset);
              const option = pubs[index]!;
              return (
                <div key={position + offset} ref={offset === 0 ? card : undefined} data-side={offset} className="planPick__face">
                  <button type="button" className="planPick__hit" tabIndex={offset ? -1 : 0}
                    aria-label={offset ? `Show ${option.name}` : `${unavailable ? "View" : added ? "Remove" : "Add"} ${pub.name} on card`}
                    aria-disabled={offset === 0 && unavailable}
                    onClick={(event) => {
                      if (event.detail && dragged.current) return;
                      if (offset) move(offset);
                      else pick();
                    }} />
                  <PubFace pub={option} position={index + 1} sign={signAt(index)} stop={stopOf(option.id)} prices={allowPintPrices} />
                </div>
              );
            })}
          </div>
          {many && <div className="planPick__nav">
            <IconButton type="button" variant="ghost" aria-label="Previous pub" onClick={() => move(-1)}><ChevronLeft size={ICON_SIZE.control} /></IconButton>
            {pubs.map((p, i) => (
              <button type="button" key={p.id} aria-label={`Pub ${i + 1}, ${p.name}`} aria-current={i === current} onClick={() => move(i - current)} />
            ))}
            <IconButton type="button" variant="ghost" aria-label="Next pub" onClick={() => move(1)}><ChevronRight size={ICON_SIZE.control} /></IconButton>
          </div>}
          <div className="planPick__hint" role="status">
            <span className="planComposer__srOnly">{pub.name}. </span>
            {cardHint(props, pub, stop, byId)}
          </div>
          <div className="planPick__actions">
            <Button type="button" variant={added ? "secondary" : "inverse"} shape="pill" size="large" onClick={pick}
              disabled={unavailable}>
              {added ? locked || replacing ? "In plan" : <>Remove <Minus size={ICON_SIZE.inline} /></> : replacing ? "Swap pub" : <>Add to plan <Plus size={ICON_SIZE.inline} /></>}
            </Button>
            {stops.length > 0 && <Button type="button" variant={added ? "inverse" : "secondary"} shape="pill" size="large" onClick={finish} aria-label={`Review plan with ${count}`}>Next · {count} <ArrowRight size={ICON_SIZE.inline} /></Button>}
          </div>
        </section>
        <section className="planPick__panel planPick__preview">
          <div className="planPick__bar">
            <Button ref={back} type="button" variant="ghost" onClick={() => showPreview(false)}><ArrowLeft size={ICON_SIZE.inline} /> Pubs</Button>
            <strong>Plan preview</strong>
            <IconButton type="button" aria-label="Close picker" onClick={() => dialog.current?.close()}><X size={ICON_SIZE.control} /></IconButton>
          </div>
          <div className="planPick__title">
            <small>{route && stops.length ? "Your route" : "Live preview"}</small>
            <h2>{stops.length ? inArea ? `${count} in ${area}` : `${count} in your plan` : "Your plan"}</h2>
          </div>
          {route && stops.length ? <Route {...props} legs={legs} /> : (
            <div className="planPick__ticket" ref={stub}>
              <div className="planPick__face" key={pub.id}>
                <PubFace pub={pub} sign={signAt(current)} stop={stop} prices={allowPintPrices} />
              </div>
              <div className="planPick__stub">
                <span aria-hidden="true" />
                {added ? `Stop ${stop + 1} of ${stops.length}` : "Not yet in your plan"}
              </div>
            </div>
          )}
          <div className="planPick__hint" role="status">
            {perHead ? <strong>{perHead} a head</strong> : stops.length ? count : "Pick a pub to start your plan."}
            {walking && <div>{walking}</div>}
          </div>
          <div className="planPick__actions">
            {stops.length > 0 && <Button type="button" variant="secondary" shape="pill" onClick={() => setRoute(!route)}><RefreshCw size={16} /> {route ? "Flip to pub" : "Flip to route"}</Button>}
            {stops.length > 0 && preview && <Button type="button" variant="inverse" shape="pill" onClick={finish}>Review plan</Button>}
          </div>
        </section>
      </div>
    </dialog>
  );
}

export default function PlanPubPicker(props: PickerProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close(review: boolean) {
    setOpen(false);
    if (review) props.onReview();
    else trigger.current?.focus();
  }
  return (
    <>
      <Button ref={trigger} type="button" variant="inverse" shape="pill" size="large" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Ticket size={ICON_SIZE.inline} /> Pick pubs in {props.area} <ChevronRight size={ICON_SIZE.inline} />
      </Button>
      {/* Moving the area rail across the phone breakpoint would dislodge a modal from the top layer. */}
      {open && createPortal(<PickerDialog {...props} onClose={close} />, document.body)}
    </>
  );
}
