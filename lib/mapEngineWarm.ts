import { MAP_LABEL_FONT, MAP_STYLES } from "@/lib/mapBasemapStyles";
import { BASEMAP_DRAWN_EVENT, PINS_VISIBLE_EVENT } from "@/lib/performanceMarks";
import { readConnection, shouldPrefetch } from "@/lib/prefetchVenue";
import { discardBody } from "@/lib/responseBody";

// The map shell starts the style, TileJSON and pin glyph reads before MapLibre
// needs them. MapLibre loads its own worker when the canvas starts.

// A pin's figure needs the label font's first range: the digits and the pound
// sign. MapLibre asks for it only once its worker has laid the pins out, and on
// a cold phone that request queued behind the basemap tiles, so the first priced
// pin waited seconds for 44 KB. The warm fills the HTTP cache MapLibre reads.
const PIN_GLYPH_RANGE = "0-255";

type BasemapTheme = keyof typeof MAP_STYLES;

const OPENING_STYLE = "pubmax-opening-style";
type StyleEngine = Pick<typeof import("maplibre-gl"), "addProtocol" | "removeProtocol">;
let opening: { theme: BasemapTheme; read: Promise<object | null> } | null | undefined;
let streetLabels: { theme: BasemapTheme; urls: string[] } | undefined;

function currentTheme(): BasemapTheme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function okResponse(request: Promise<Response>): Promise<Response | null> {
  return request.then(
    (response) => {
      if (response.ok) return response;
      discardBody(response);
      return null;
    },
    () => null,
  );
}

function readToEnd(url: string): void {
  void okResponse(fetch(url))
    .then((response) => response?.arrayBuffer())
    .catch(() => {});
}

// The worker discovers these glyphs after the road symbols arrive. Start them
// once a selected pub has its price panel, without competing with its download.
export function warmStreetLabelsForVenue(): void {
  if (!streetLabels || document.hidden || !navigator.onLine || currentTheme() !== streetLabels.theme) return;
  const connection = readConnection(navigator);
  if (!shouldPrefetch(connection) || connection?.effectiveType === "3g") return;
  if (!performance.getEntriesByName?.(PINS_VISIBLE_EVENT).length || performance.getEntriesByName(BASEMAP_DRAWN_EVENT).length) return;
  const { urls } = streetLabels;
  streetLabels = undefined;
  for (const url of urls) readToEnd(url);
}

async function warmStyle(theme: BasemapTheme): Promise<object | null> {
  const response = await okResponse(fetch(MAP_STYLES[theme]));
  const style: unknown = await response?.json().catch(() => null);
  if (!style || typeof style !== "object" || !("sources" in style) ||
      !style.sources || typeof style.sources !== "object" ||
      !("layers" in style) || !Array.isArray(style.layers)) return null;
  if ("glyphs" in style && typeof style.glyphs === "string") {
    readToEnd(style.glyphs.replace("{fontstack}", MAP_LABEL_FONT).replace("{range}", PIN_GLYPH_RANGE));
    const glyphs = style.glyphs;
    const template = new URL(MAP_STYLES[theme]).origin + "/fonts/{fontstack}/{range}.pbf";
    if (glyphs === template) {
      const layers = style.layers;
      const fonts = ["Noto Sans Regular", "Noto Sans Italic"].filter((font) =>
        layers.some((layer) => layer?.layout?.["text-font"]?.[0] === font));
      streetLabels = { theme, urls: fonts.map((font) => glyphs.replace("{fontstack}", font).replace("{range}", PIN_GLYPH_RANGE)) };
    }
  }
  for (const source of Object.values(style.sources)) {
    if (source && typeof source === "object" && "url" in source && typeof source.url === "string") {
      readToEnd(source.url);
    }
  }
  return style;
}

/** Start the map engine's own downloads. Once per page, and it never throws. */
export function warmMapEngine(): void {
  if (opening !== undefined || typeof fetch !== "function" || typeof document === "undefined") return;
  const theme = currentTheme();
  opening = { theme, read: warmStyle(theme).catch(() => null) };
}

/** Settles when the opening style is here, or cannot be read. */
export function openingStyleRead(): Promise<unknown> {
  warmMapEngine();
  return opening?.read ?? Promise.resolve();
}

// MapLibre accepts a URL or a finished style, but the shell's read may still
// be in flight. Until style.load, restoring a lost WebGL context reuses this URL.
export function openingStyle(theme: BasemapTheme, engine: StyleEngine): { url: string; release?: () => void } {
  const pending = opening;
  opening = null;
  const url = MAP_STYLES[theme];
  if (pending?.theme !== theme) return { url };
  engine.addProtocol(OPENING_STYLE, async (_, { signal }) => {
    const data = await pending.read;
    signal.throwIfAborted();
    if (data) return { data };
    const response = await fetch(url, { signal });
    if (!response.ok) {
      discardBody(response);
      throw new Error(`Map style unavailable (${response.status})`);
    }
    const retry = await response.json();
    signal.throwIfAborted();
    return { data: retry };
  });
  return { url: `${OPENING_STYLE}://${theme}`, release: () => engine.removeProtocol(OPENING_STYLE) };
}
