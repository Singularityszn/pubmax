"use client";

// Each priced pin shows how many drinks £20 or €20 in its local currency
// buys there ("6 pints"), and a priced cluster reads "up to" its best count.
// It rewrites only the tag text of the pin and cluster layers, from the figure
// the tag already prints (`figureGbp`, `minPrice`), so a pub with no price
// shows nothing new and no pin moves. Turning the lens off puts the text back.

import { useLayoutEffect } from "react";
import type * as maplibregl from "maplibre-gl";

import { CLUSTER_FIGURE_EXPR } from "@/components/map/canvas/filters";
import type { DrinkCategory } from "@/lib/drinks";
import { TWENTY_BUYS_BUDGET_MINOR, takeTwentyBuysCountUp, twentyBuysUnits } from "@/lib/twentyBuys";

const PIN_LAYERS = ["pubs-point", "pubs-point-selected", "pubs-price-pill", "pubs-price-pill-selected", "uk-base-point", "uk-base-unnamed-point", "uk-base-pill-selected", "coffee-pilot-point"] as const;
const CLUSTER_LAYER = "cluster-count";
const MARK = "__twentyBuys";
const COUNT_UP_MS = 650;
const COUNT_UP_STEP_MS = 65;

type Expr = unknown;
const PRICE_LABEL = JSON.stringify(["get", "priceLabel"]);
const CLUSTER_FIGURE = JSON.stringify(CLUSTER_FIGURE_EXPR);

function countLabel(price: Expr, [one, many]: readonly [Expr, Expr], share: number): Expr {
  const whole = ["floor", ["/", TWENTY_BUYS_BUDGET_MINOR, ["round", ["*", price, 100]]]];
  const count = share >= 1 ? whole : ["floor", ["*", whole, share]];
  return ["concat", ["to-string", count], " ", ["case", ["==", count, 1], one, many]];
}

/** The same expression with every price tag swapped for its count. */
function rewrite(expression: Expr, drink: DrinkCategory, share: number): Expr {
  const walk = (node: Expr): Expr => {
    if (typeof node === "string") return node === "from" ? "up to" : node;
    if (!Array.isArray(node)) return node;
    const json = JSON.stringify(node);
    if (node[0] === "get" && node[1] === "estimateLabel") return ["case", ["has", "unnamed"], ["get", "name"], ""];
    if (node[0] === "get" && node[1] === "listedPriceLabel") {
      return ["case",
        ["has", "listedPriceEur"], countLabel(["get", "listedPriceEur"], twentyBuysUnits("beer"), share),
        ["has", "listedPriceGbp"], countLabel(["get", "listedPriceGbp"], twentyBuysUnits("beer"), share),
        ""];
    }
    if (node[0] === "get" && node[1] === "label" && drink === "coffee") {
      return countLabel(["get", "figureGbp"], [["get", "drink"], ["concat", ["get", "drink"], "s"]], share);
    }
    if (json === PRICE_LABEL) {
      return ["case", ["has", "figureGbp"], countLabel(["get", "figureGbp"], twentyBuysUnits(drink), share), node];
    }
    if (json === CLUSTER_FIGURE) return countLabel(["get", "minPrice"], twentyBuysUnits(drink), share);
    return node.map(walk);
  };
  // A marker the map keeps, so a rebuilt style (theme, breakpoint) is noticed.
  return ["let", MARK, 1, walk(expression)];
}

function isRewritten(expression: Expr): boolean {
  return Array.isArray(expression) && expression[0] === "let" && expression[1] === MARK;
}

const originals = new WeakMap<maplibregl.Map, Map<string, Expr>>();

function apply(map: maplibregl.Map, drink: DrinkCategory, share: number, force: boolean): void {
  const saved = originals.get(map) ?? new Map<string, Expr>();
  originals.set(map, saved);
  for (const id of [...PIN_LAYERS, CLUSTER_LAYER]) {
    if (!map.getLayer(id)) continue;
    const current = map.getLayoutProperty(id, "text-field");
    if (!isRewritten(current)) saved.set(id, current);
    else if (!force) continue;
    const original = saved.get(id);
    if (original === undefined) continue;
    map.setLayoutProperty(id, "text-field", rewrite(original, drink, share) as maplibregl.ExpressionSpecification);
  }
}

function restore(map: maplibregl.Map): void {
  const saved = originals.get(map);
  if (!saved) return;
  for (const [id, original] of saved) {
    if (map.getLayer(id) && isRewritten(map.getLayoutProperty(id, "text-field"))) {
      map.setLayoutProperty(id, "text-field", original as maplibregl.ExpressionSpecification);
    }
  }
  originals.delete(map);
}

function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export default function TwentyBuysLayer({ map, drink }: { map: maplibregl.Map | null; drink: DrinkCategory }) {
  useLayoutEffect(() => {
    if (!map) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = () => {
      try {
        apply(map, drink, 1, false);
      } catch {
        // The style is between loads. The next idle applies the lens.
      }
    };
    const run = (started: number) => {
      const share = Math.min(1, (performance.now() - started) / COUNT_UP_MS);
      try {
        apply(map, drink, share, true);
      } catch {
        return;
      }
      if (share < 1) timer = setTimeout(() => run(started), COUNT_UP_STEP_MS);
    };
    if (takeTwentyBuysCountUp() && !reducedMotion()) run(performance.now());
    else {
      try {
        apply(map, drink, 1, true);
      } catch {
        // Applied on the next idle.
      }
    }
    // The first priced frame can precede idle by the whole tile load.
    map.on("styledata", settle);
    map.on("idle", settle);
    return () => {
      if (timer) clearTimeout(timer);
      map.off("styledata", settle);
      map.off("idle", settle);
      try {
        restore(map);
      } catch {
        // The map may already be gone.
      }
    };
  }, [map, drink]);

  return null;
}
