import type { GeoJSONSource, Map as LiveMap, MapGeoJSONFeature, MapMouseEvent } from "maplibre-gl";
import packedOpeningData from "virtual:opening-pubs-data";

import { buildDonutMarkerSvg, clusterLabelText, donutOuterRadius, readMinPriceBand } from "@/lib/donutClusterGeometry";
import { formatPinPriceLabel } from "@/lib/formatGbp";
import { lngLatOf } from "@/lib/geo";
import { iconId, PILL_BOX, pillIconKey, PUB_ICON_SPECS } from "@/lib/mapPubIcons";
import { MAP_PIN_READY_CEILING_MS, MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";
import { markPubmaxTiming, PINS_VISIBLE_EVENT } from "@/lib/performanceMarks";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { watchPaintedPrice } from "@/lib/watchPaintedPrice";
import { addSceneLayer } from "./addSceneLayer";
import { buildPubs } from "./buildPubsScene";
import { PUB_FIRST_LAYERS, resolveClickHit } from "./clickHitPriority";
import { installPaintedPinProbe } from "./paintedPinProbe";
import { addDrawnMapIcon, iconTokensFor, MAP_ICON_PIXEL_RATIO, MAP_LABEL_FONT, readTokens, type Tokens } from "./tokens";

const PUB_ICON_BY_ID = new Map(PUB_ICON_SPECS.map((spec) => [iconId(spec.ns, spec.key), spec]));

function unpackOpeningPubs(): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const { icons, kinds, drinkKinds, features } = packedOpeningData;
  return {
    type: "FeatureCollection",
    features: features.map((row) => {
      const [
        id,
        name,
        lng,
        lat,
        bucket,
        iconIdx,
        kindIdx,
        drinkKindIdx,
        entranceSeed,
        fairPence,
        priceLabel,
        clusterPrice,
        figureGbp,
        flags,
      ] = row;
      return {
        type: "Feature",
        properties: {
          id,
          fairPence,
          name,
          kind: kinds[kindIdx],
          bucket,
          story: Boolean(flags & 1),
          drops: Boolean(flags & 2),
          provisional: Boolean(flags & 4),
          serves: Boolean(flags & 8),
          drinkKind: drinkKinds[drinkKindIdx],
          scraped: Boolean(flags & 16),
          icon: icons[iconIdx],
          entranceSeed,
          ...(priceLabel !== null ? { priceLabel } : {}),
          ...(clusterPrice !== null ? { clusterPrice } : {}),
          ...(figureGbp !== null ? { figureGbp } : {}),
          ...(flags & 32 ? { legacyOsmBar: true } : {}),
        },
        geometry: {
          type: "Point",
          coordinates: [lng, lat],
        },
      };
    }),
  };
}

// The existing popover handoff (useEarlyVenueSelection) takes this pub to
// the full inspector as soon as the app can answer.
function showPrice(properties: GeoJSON.GeoJsonProperties) {
  if (!properties?.id || !properties.name) return;
  const existing = Array.from(document.querySelectorAll<HTMLElement>(".mapEarlyDetail[data-figure]"))
    .find((node) => node.dataset.venueId === properties.id && node.dataset.figure === properties.priceLabel);
  if (existing) {
    existing.showPopover();
    return;
  }
  const detail = document.createElement("div");
  detail.className = "mapEarlyDetail";
  detail.popover = "auto";
  detail.role = "dialog";
  detail.dataset.venueId = properties.id;
  detail.setAttribute("aria-label", properties.name);
  const title = document.createElement("h2");
  title.textContent = properties.name;
  const price = document.createElement("p");
  price.textContent = properties.priceLabel ?? "";
  const link = document.createElement("a");
  link.href = venueMapUrl(properties.id);
  link.textContent = "Open full details";
  detail.append(title, price, link);
  document.body.append(detail);
  detail.addEventListener("toggle", () => {
    if (!detail.matches(":popover-open")) detail.remove();
  });
  detail.showPopover();
}

// Read the displayed minimum from the same cluster while the opening source
// still exists. A different pub must never answer for an unmatched price.
async function cheapestPub(map: LiveMap, properties: GeoJSON.GeoJsonProperties) {
  if (!properties) return;
  const { cluster_id, point_count, minPrice } = properties;
  const source = map.getSource<GeoJSONSource>("pubs");
  const leaves = await source?.getClusterLeaves(cluster_id, point_count, 0);
  return leaves?.find((leaf) => leaf.properties?.clusterPrice === minPrice)?.properties;
}

function movingPill(price: string, bucket: number, tokens: Tokens, dark: boolean) {
  const icon = PUB_ICON_BY_ID.get(iconId("pill", pillIconKey(bucket)));
  const canvas = document.createElement("canvas");
  const { width, height } = PILL_BOX;
  canvas.width = width * MAP_ICON_PIXEL_RATIO;
  canvas.height = height * MAP_ICON_PIXEL_RATIO;
  canvas.style.cssText = `width:${width}px;height:${height}px`;
  const context = canvas.getContext("2d");
  if (!icon || !context) return document.createTextNode(price);
  context.scale(MAP_ICON_PIXEL_RATIO, MAP_ICON_PIXEL_RATIO);
  icon.draw(context, iconTokensFor(tokens, dark));
  context.font = "bold 12px sans-serif";
  context.fillStyle = tokens.ink;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(price, width / 2 + 3, height / 2, width - 15);
  return canvas;
}

// Replacing a MapLibre style clears the canvas and its hit targets together.
// The old frame can cover the new scene only while the camera stays still.
function holdPrices(map: LiveMap, clusters: Map<number, GeoJSON.GeoJsonProperties>, tokens: Tokens, dark: boolean): boolean {
  const canvas = map.getCanvas();
  const still = document.createElement("canvas");
  still.width = canvas.width;
  still.height = canvas.height;
  const context = still.getContext("2d");
  if (!context) return false;
  // WebGL only guarantees a readable buffer in the task that drew it.
  map.redraw();
  context.drawImage(canvas, 0, 0);
  const layer = document.createElement("div");
  layer.className = "mapHeldPrices";
  layer.style.cssText = "position:absolute;inset:0;pointer-events:none";
  still.style.cssText = "width:100%;height:100%";
  layer.append(still);
  const targets: { button: HTMLButtonElement; location: [number, number]; draw: () => void }[] = [];
  const captions = new Set(map.queryRenderedFeatures({ layers: ["cluster-count-badge"] })
    .map((feature) => feature.properties.cluster_id));
  const outerRadius = donutOuterRadius(map.getZoom());
  const ink = dark ? tokens.ink : tokens.inkDeep;
  for (const feature of map.queryRenderedFeatures({ layers: PRICE_LAYERS })) {
    if (feature.geometry.type !== "Point") continue;
    const props = feature.properties;
    const pub = props.cluster ? clusters.get(props.cluster_id) : props;
    if (!pub?.id || !pub.priceLabel) continue;
    const location = lngLatOf(feature.geometry.coordinates);
    if (!location) continue;
    const { x, y } = map.project(location);
    const button = document.createElement("button");
    button.type = "button";
    const figure = props.cluster ? formatPinPriceLabel(props.minPrice) : null;
    const total = Number(props.point_count);
    button.setAttribute("aria-label", figure
      ? `${clusterLabelText(figure, total)}, ${pub.name}` : `${pub.name} ${pub.priceLabel}`);
    button.style.cssText = `position:absolute;left:${x}px;top:${y}px;transform:translate(-50%,-50%);width:44px;height:44px;background:transparent;border:0;pointer-events:auto;display:grid;place-items:center;padding:0`;
    button.onclick = (event) => {
      event.stopPropagation();
      showPrice(pub);
    };
    layer.append(button);
    const draw = () => {
      if (!figure) {
        button.append(movingPill(pub.priceLabel, pub.bucket, tokens, dark));
        return;
      }
      const band = readMinPriceBand(props);
      button.innerHTML = buildDonutMarkerSvg({
        total, figure, outerRadius, discColor: tokens.panelRaised, trackColor: tokens.line,
        casingColor: ink, textColor: ink, figureColor: band === null ? ink : tokens.bandInk[band],
        countCaption: captions.has(props.cluster_id),
      });
    };
    targets.push({ button, location, draw });
  }
  // Drags starting on a price must reach the same MapLibre handlers as the ground.
  map.getCanvasContainer().append(layer);
  let following = map.isMoving();
  const follow = (event: { originalEvent?: unknown }) => {
    if (!following && !event.originalEvent) return;
    if (still.parentNode) {
      following = true;
      still.remove();
      for (const target of targets) target.draw();
    }
    for (const { button, location } of targets) {
      const { x, y } = map.project(location);
      button.style.left = `${x}px`;
      button.style.top = `${y}px`;
    }
  };
  map.on("move", follow);
  const drop = () => {
    window.clearTimeout(timer);
    observer.disconnect();
    window.removeEventListener(MAP_PIN_REVEAL_EVENT, onReveal);
    map.off("move", follow);
    map.off("remove", drop);
    layer.remove();
  };
  const timer = window.setTimeout(drop, MAP_PIN_READY_CEILING_MS);
  // React can lift the loading frame after the pins paint. Until it does,
  // the app canvas cannot take taps, so keep the last frame's buttons.
  const observer = new MutationObserver(drop);
  const onReveal = () => {
    const root = document.documentElement;
    if (root.dataset.mapBoot !== "held") return drop();
    observer.observe(root, { attributeFilter: ["data-map-boot"] });
  };
  window.addEventListener(MAP_PIN_REVEAL_EVENT, onReveal);
  map.on("remove", drop);
  return true;
}

const PRICE_LAYERS = ["cluster-count", "pubs-price-pill"];

// This entry is bundled separately with precomputed opening features from
// build_map_opening_pubs.mjs, using the same default filter and price stack.
export function drawBakedOpeningPubs(
  map: LiveMap, dark: boolean, signal: AbortSignal, show: (hold: () => boolean) => void,
) {
  if (signal.aborted) return;
  const pubsData = unpackOpeningPubs();
  if (!pubsData.features.length || signal.aborted) return;
  const tokens = readTokens();
  const clusters = new Map<number, GeoJSON.GeoJsonProperties>();
  const onClick = ({ point }: MapMouseEvent) => {
    const layers = PUB_FIRST_LAYERS.filter((id) => map.getLayer(id));
    const hit = resolveClickHit(map.queryRenderedFeatures(point, { layers }));
    if (hit?.kind === "pub") return showPrice(hit.feature.properties);
    if (hit?.kind !== "cluster") return;
    const props = hit.feature.properties;
    const pub = clusters.get(props.cluster_id);
    if (pub) return showPrice(pub);
    void cheapestPub(map, props).then((found) => {
      if (!signal.aborted && found) showPrice(found);
    }).catch(() => { /* The app can replace the source during a tap. */ });
  };
  let stop = () => {};
  function onDraw() {
    if (!map.isSourceLoaded("pubs")) return;
    const prices = map.queryRenderedFeatures({ layers: PRICE_LAYERS });
    if (!prices.length) return;
    map.off("render", onDraw);
    // The app can take over on this very frame. Resolve the tap targets
    // before publishing the handoff, while the worker still owns this source.
    void cacheClusters(prices).then(ready);
  }
  function cacheClusters(prices: MapGeoJSONFeature[]) {
    return Promise.allSettled(prices.map(async ({ properties }) => {
      if (!properties.cluster || clusters.has(properties.cluster_id)) return;
      const pub = await cheapestPub(map, properties);
      if (pub) clusters.set(properties.cluster_id, pub);
    }));
  }
  // A gesture can bring different clusters into the frame the app will hold.
  function onIdle() {
    void cacheClusters(map.queryRenderedFeatures({ layers: PRICE_LAYERS }));
  }
  function ready() {
    if (signal.aborted) return;
    map.on("click", onClick);
    map.on("idle", onIdle);
    const removeProbe = installPaintedPinProbe(map);
    const cancel = watchPaintedPrice(MAP_PIN_READY_CEILING_MS, performance.now());
    stop = () => { cancel(); removeProbe(); };
    markPubmaxTiming(PINS_VISIBLE_EVENT);
    show(() => holdPrices(map, clusters, tokens, dark));
  }
  signal.addEventListener("abort", () => {
    map.setMissingStyleImageResolver(null);
    map.off("render", onDraw);
    map.off("click", onClick);
    map.off("idle", onIdle);
    stop();
  }, { once: true });
  const iconTokens = iconTokensFor(tokens, dark);
  map.setMissingStyleImageResolver((id) => {
    if (map.hasImage(id)) return;
    const spec = PUB_ICON_BY_ID.get(id);
    if (spec) addDrawnMapIcon(map, spec, iconTokens);
  });
  buildPubs({
    map, tokens, dark, pubsData, addLayerOnce: (...args) => addSceneLayer(map, ...args),
    textFont: [MAP_LABEL_FONT], bandMemberIds: [], bandColor: tokens.ink, selectedId: "",
  });
  map.on("render", onDraw);
}
