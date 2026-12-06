"use client";

import { Sparkles } from "lucide-react";
import { useMemo } from "react";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { formatPence } from "@/lib/formatGbp";
import type { NightArea } from "@/lib/nightAreas";
import { planAreaMapPoints, planAreaPubs, planAreaSuggestedRoute } from "@/lib/planAreaPubs";
import type { PlanVenueOption } from "@/lib/planVenueOptions";

import "./planAreaStep.css";

const LIST_LIMIT = 6;
const MAP_FRAME = { width: 340, height: 200, pad: 34 };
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
  areas, pubs, indexStatus, chosen, selected, canAdd, allowPintPrices, onSelect, onToggle, onSuggest,
}: {
  areas: readonly NightArea[];
  pubs: readonly PlanVenueOption[];
  indexStatus: "reading" | "read" | "failed";
  /** The route's pub ids, in stop order. */
  chosen: readonly string[];
  selected: string | null;
  canAdd: boolean;
  allowPintPrices: boolean;
  onSelect: (slug: string) => void;
  onToggle: (pub: PlanVenueOption) => void;
  onSuggest: (pubs: PlanVenueOption[]) => void;
}) {
  const byArea = useMemo(() => planAreaPubs(pubs, areas), [pubs, areas]);
  const area = areas.find((candidate) => candidate.slug === selected);
  const list = area ? (byArea.get(area.slug)?.pubs ?? []).slice(0, LIST_LIMIT) : [];
  const points = planAreaMapPoints(list, MAP_FRAME);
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
      <div className="planArea__cards">
        {areas.map((candidate) => {
          const count = indexStatus === "read" ? byArea.get(candidate.slug)?.pricedCount ?? 0 : null;
          return (
            <button key={candidate.slug} type="button" className="planArea__card" aria-pressed={candidate.slug === selected} onClick={() => onSelect(candidate.slug)}>
              <span className="planArea__emoji" aria-hidden="true">{AREA_EMOJI[candidate.slug] ?? "🍺"}</span>
              <strong>{candidate.name}</strong>
              {count === null ? null : <small>{count} priced {count === 1 ? "pub" : "pubs"}</small>}
            </button>
          );
        })}
      </div>
      {!area ? null : indexStatus === "reading" ? (
        <p className="planArea__status" role="status">Loading pubs…</p>
      ) : indexStatus === "failed" ? null : list.length === 0 ? (
        <p className="planArea__status" role="status">No pubs listed in {area.name} yet. Find a pub by name.</p>
      ) : (
        <>
          <h2 className="planArea__label">Pubs in {area.name} · tap a pin or Add</h2>
          <div className="planArea__map">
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
                  <em>{price(pub) ?? "–"}</em>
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
                  <span className="planArea__price" data-priced={price(pub) ? "true" : undefined}>{price(pub) ?? "No price yet"}</span>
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
