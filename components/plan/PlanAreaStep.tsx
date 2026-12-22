"use client";

import { PintPriceBadge } from "@/components/PriceBadge";
import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { IconButton } from "@/components/ui/icon-button";
import { formatPence } from "@/lib/formatGbp";
import type { NightArea } from "@/lib/nightAreas";
import { planAreaMapPoints, planAreaPubs, planAreaSuggestedRoute } from "@/lib/planAreaPubs";
import type { PlanVenueOption } from "@/lib/planVenueOptions";

import "./planAreaStep.css";

const LIST_LIMIT = 6;
const MAP_FRAME = { width: 340, height: 200, pad: 34 };
const DEFAULT_BOX = { width: 340, height: 200, cellWidth: 62, cellHeight: 68, top: 26 };

function usePinBox(pubs: readonly PlanVenueOption[]) {
  const map = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState(DEFAULT_BOX);
  useLayoutEffect(() => {
    const frame = map.current;
    if (!frame) return;
    const labels = Array.from(frame.querySelectorAll<HTMLElement>("button > em"));
    const measure = () => {
      const width = frame.clientWidth;
      if (!width || !labels.length) return;
      const cellWidth = Math.max(52, ...labels.map((label) => Math.ceil(label.getBoundingClientRect().width) + 8));
      const cellHeight = Math.max(52, ...labels.map((label) => {
        return label.offsetTop + label.offsetHeight + 8;
      }));
      const height = frame.clientHeight;
      setBox((old) => old.width === width && old.height === height && old.cellWidth === cellWidth && old.cellHeight === cellHeight
        ? old : { width, height, cellWidth, cellHeight, top: DEFAULT_BOX.top });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    labels.forEach((label) => observer.observe(label));
    return () => observer.disconnect();
  }, [pubs]);
  return { map, box };
}

function separatePins(pubs: readonly PlanVenueOption[], box: typeof DEFAULT_BOX) {
  const { width, cellWidth, cellHeight, top } = box;
  const columns = Math.max(1, Math.floor(width / cellWidth));
  const minHeight = Math.ceil(pubs.length / columns) * cellHeight;
  const height = Math.max(box.height, minHeight);
  const rows = Math.max(1, Math.floor(height / cellHeight));
  const points = planAreaMapPoints(pubs, { width, height, pad: Math.min(width / 2, height / 2, 34) });
  // Reserve one non-overlapping position per pin before bringing each closer to its coordinates.
  const slots = Array.from({ length: rows * columns }, (_, i) => ({
    x: (i % columns + 0.5) * width / columns,
    y: (Math.floor(i / columns) + 0.5) * height / rows - cellHeight / 2 + top,
  }));
  const positions = Array.from(points, ([id, point]) => {
    const x = Math.max(cellWidth / 2, Math.min(width - cellWidth / 2, point.x * width / 100));
    const y = Math.max(top, Math.min(height - cellHeight + top, point.y * height / 100));
    const distance = (slot: { x: number; y: number }) => Math.hypot(slot.x - x, slot.y - y);
    const reserved = slots.sort((a, b) => distance(a) - distance(b)).shift()!;
    return { id, x, y, placed: reserved };
  });
  for (const pin of positions) {
    if (positions.every((other) => other === pin || Math.abs(other.placed.x - pin.x) >= cellWidth
      || Math.abs(other.placed.y - pin.y) >= cellHeight)) pin.placed = { x: pin.x, y: pin.y };
    points.set(pin.id, { x: pin.placed.x * 100 / width, y: pin.placed.y * 100 / height });
  }
  return { points, minHeight };
}
const AREA_EMOJI: Record<string, string> = {
  clapham: "🌳", victoria: "🚉", "piccadilly-soho": "🎭", "canary-wharf": "🏙️", barnes: "🦆", chiswick: "🌿",
  shoreditch: "🎨", camden: "🎸", brixton: "🎶", "bermondsey-london-bridge": "🌉", "kings-cross": "🚂",
  islington: "🎪", dalston: "🪩", peckham: "🌇", greenwich: "🧭", hammersmith: "🚣", balham: "🍷",
  marylebone: "🫖", richmond: "🦌", putney: "⛵",
};

/**
 * The create sheet's area step: a card for each area, then the chosen area's
 * pubs on a small map and in a list, cheapest listed pint first. A pin or an
 * Add puts the pub on the route. A second tap takes it off.
 */
export default function PlanAreaStep({
  areas, pubs, indexStatus, chosen, selected, initialArea, canAdd, allowPintPrices, renderPicker, onSelect, onToggle, onSuggest,
}: {
  areas: readonly NightArea[];
  pubs: readonly PlanVenueOption[];
  indexStatus: "reading" | "read" | "failed";
  /** The route's pub ids, in stop order. */
  chosen: readonly string[];
  selected: string | null;
  initialArea?: string | null;
  canAdd: boolean;
  allowPintPrices: boolean;
  renderPicker: (area: NightArea, options: PlanVenueOption[]) => ReactNode;
  onSelect: (slug: string) => void;
  onToggle: (pub: PlanVenueOption) => void;
  onSuggest: (pubs: PlanVenueOption[]) => void;
}) {
  const cards = useRef<HTMLDivElement>(null);
  const initialCard = useRef<HTMLButtonElement>(null);
  const initialScrolled = useRef(false);
  const [canScrollPrevious, setCanScrollPrevious] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const scrollAreas = (direction: -1 | 1) => {
    const container = cards.current;
    if (!container) return;
    const positions = Array.from(container.children, (card) => (card as HTMLElement).offsetLeft - container.offsetLeft);
    const current = container.scrollLeft;
    const target = direction === 1
      ? positions.find((position) => position > current + 1)
      : positions.findLast((position) => position < current - 1);
    if (target === undefined) return;
    container.scrollTo({
      left: target,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  };
  useEffect(() => {
    const container = cards.current;
    if (!container) return;
    const updateScrollState = () => {
      setCanScrollPrevious(container.scrollLeft > 1);
      setCanScrollNext(container.scrollLeft + container.clientWidth < container.scrollWidth - 1);
    };
    updateScrollState();
    container.addEventListener("scroll", updateScrollState, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateScrollState);
    observer?.observe(container);
    return () => {
      container.removeEventListener("scroll", updateScrollState);
      observer?.disconnect();
    };
  }, [areas.length]);
  useLayoutEffect(() => {
    const container = cards.current;
    const card = initialCard.current;
    if (initialScrolled.current || !initialArea || !container || !card) return;
    const bounds = container.getBoundingClientRect();
    const target = card.getBoundingClientRect();
    const style = getComputedStyle(container);
    const left = bounds.left + (parseFloat(style.paddingLeft) || 0);
    const right = bounds.right - (parseFloat(style.paddingRight) || 0);
    if (target.left < left) container.scrollLeft += target.left - left;
    else if (target.right > right) container.scrollLeft += target.right - right;
    initialScrolled.current = true;
  }, [initialArea]);
  const byArea = useMemo(() => planAreaPubs(pubs, areas), [pubs, areas]);
  const area = areas.find((candidate) => candidate.slug === selected);
  const list = useMemo(() => area ? (byArea.get(area.slug)?.pubs ?? []).slice(0, LIST_LIMIT) : [], [area, byArea]);
  const { map, box } = usePinBox(list);
  const { points, minHeight } = separatePins(list, box);
  const suggested = area ? planAreaSuggestedRoute(byArea.get(area.slug)?.pubs ?? []) : [];
  const price = (pub: PlanVenueOption) => allowPintPrices && pub.listedPint ? formatPence(pub.listedPint.pence) : null;
  const routeLine = chosen.flatMap((id) => {
    const point = points.get(id);
    return point ? [`${(point.x * MAP_FRAME.width) / 100},${(point.y * MAP_FRAME.height) / 100}`] : [];
  });
  if (areas.length === 0) return null;

  return (
    <section className="planArea" aria-labelledby="plan-area-title">
      <h2 id="plan-area-title" className="planArea__label">Area</h2>
      <div className="planArea__rail" data-can-scroll-previous={canScrollPrevious} data-can-scroll-next={canScrollNext}>
        <IconButton type="button" className="planArea__scrollButton planArea__scrollButton--previous" aria-label="Show previous areas" aria-disabled={!canScrollPrevious} onClick={() => { if (canScrollPrevious) scrollAreas(-1); }}>
          <ChevronLeft size={20} aria-hidden="true" />
        </IconButton>
        <div className="planArea__viewport">
          <div ref={cards} className="planArea__cards">
            {areas.map((candidate) => {
              const count = indexStatus === "read" ? byArea.get(candidate.slug)?.pricedCount ?? 0 : null;
              return (
                <button key={candidate.slug} ref={candidate.slug === initialArea ? initialCard : undefined} type="button" className="planArea__card" aria-pressed={candidate.slug === selected} onClick={() => onSelect(candidate.slug)}>
                  <span className="planArea__emoji" aria-hidden="true">{AREA_EMOJI[candidate.slug] ?? "🍺"}</span>
                  <strong>{candidate.name}</strong>
                  <small>{count === null ? "\u00a0" : `${count} priced ${count === 1 ? "pub" : "pubs"}`}</small>
                </button>
              );
            })}
          </div>
        </div>
        <IconButton type="button" className="planArea__scrollButton planArea__scrollButton--next" aria-label="Show next areas" aria-disabled={!canScrollNext} onClick={() => { if (canScrollNext) scrollAreas(1); }}>
          <ChevronRight size={20} aria-hidden="true" />
        </IconButton>
      </div>
      {!area ? null : indexStatus === "reading" ? (
        <p className="planArea__status" role="status">Loading pubs…</p>
      ) : indexStatus === "failed" ? null : list.length === 0 ? (
        <p className="planArea__status" role="status">No pubs listed in {area.name} yet. Find a pub by name.</p>
      ) : (
        <>
          {renderPicker(area, list)}
          <h2 className="planArea__label">Pubs in {area.name} · tap a pin or Add</h2>
          <div ref={map} className="planArea__map" style={{ minHeight: minHeight + 2 }}>
            <svg viewBox={`0 0 ${MAP_FRAME.width} ${MAP_FRAME.height}`} preserveAspectRatio="none" aria-hidden="true">
              {routeLine.length > 1 ? <polyline points={routeLine.join(" ")} /> : null}
            </svg>
            {list.map((pub) => {
              const point = points.get(pub.id);
              if (!point) return null;
              const stop = chosen.indexOf(pub.id);
              return (
                <button key={pub.id} type="button" className="planArea__pin" style={{ left: `${point.x}%`, top: `${point.y}%` }}
                  aria-pressed={stop > -1} disabled={stop === -1 && !canAdd}
                  aria-label={`${stop > -1 ? "Remove" : "Add"} ${pub.name}, ${price(pub) ?? "no price yet"}`} onClick={() => onToggle(pub)}>
                  <span>{stop > -1 ? stop + 1 : ""}</span>
                  <em>{price(pub) && pub.listedPint ? <PintPriceBadge priceGbp={pub.listedPint.pence / 100} venueId={pub.id} place={pub} label={price(pub) ?? undefined} size="compact" /> : "–"}</em>
                </button>
              );
            })}
          </div>
          <ul className="planArea__list">
            {list.map((pub) => {
              const stop = chosen.indexOf(pub.id);
              return (
                <li key={pub.id}>
                  <span className="planArea__name">
                    <strong>{pub.name}</strong>
                    <small>{pub.locality ?? pub.borough ?? area.name}</small>
                  </span>
                  {price(pub) && pub.listedPint ? <PintPriceBadge priceGbp={pub.listedPint.pence / 100} venueId={pub.id} place={pub} label={price(pub) ?? undefined} size="compact" /> : <span className="planArea__price">No price yet</span>}
                  <Chip aria-pressed={stop > -1} disabled={stop === -1 && !canAdd} aria-label={`${stop > -1 ? "Remove" : "Add"} ${pub.name}`} onClick={() => onToggle(pub)}>
                    {stop > -1 ? `${stop + 1} · Added` : "Add"}
                  </Chip>
                </li>
              );
            })}
          </ul>
          {suggested.length > 0 ? (
            <Button type="button" variant="secondary" shape="pill" className="planArea__suggest" onClick={() => onSuggest(suggested)}>
              <Sparkles size={18} aria-hidden="true" />
              Suggest a route
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
