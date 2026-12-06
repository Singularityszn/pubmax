import type * as maplibregl from "maplibre-gl";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";

const PRICE_PILL_LAYERS = ["pubs-price-pill", "pubs-price-pill-selected"] as const;
const wired = new WeakSet<maplibregl.Map>();

function pricePillLabel(phone: boolean): maplibregl.ExpressionSpecification {
  return phone
    ? ["case", ["boolean", ["get", "estimated"], false], ["get", "name"],
      ["format", ["get", "priceLabel"], {}, "  ", {}, ["get", "name"], { "font-scale": 0.84 }]]
    : ["get", "priceLabel"];
}

export function viewportPricePillLabel(map: maplibregl.Map): maplibregl.ExpressionSpecification {
  if (typeof matchMedia !== "function") return pricePillLabel(false);
  const phone = matchMedia(MOBILE_MEDIA_QUERY);
  if (!wired.has(map)) {
    wired.add(map);
    const sync = () => {
      for (const id of PRICE_PILL_LAYERS) {
        if (map.getLayer(id)) map.setLayoutProperty(id, "text-field", pricePillLabel(phone.matches));
      }
    };
    phone.addEventListener("change", sync);
    map.once("remove", () => phone.removeEventListener("change", sync));
  }
  return pricePillLabel(phone.matches);
}
