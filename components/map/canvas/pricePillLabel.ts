import type * as maplibregl from "maplibre-gl";

export function viewportPricePillLabel(_map: maplibregl.Map): maplibregl.ExpressionSpecification {
  void _map;
  return ["get", "priceLabel"];
}
