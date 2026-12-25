import { readFileSync } from "node:fs";
import { join } from "node:path";

import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import manifest from "@/components/map/canvas/mapIconSprite.json";
import {
  iconTokensFor,
  mapIconImageOptions,
  readTokens,
  type Tokens,
} from "@/components/map/canvas/tokens";
import { MAP_ICON_SPECS, iconId, type IconTokens, type IconSpec } from "@/lib/mapIcons";
import {
  MAP_ICON_TOKEN_CSS_PROPERTIES,
  mapIconSpriteFingerprint,
} from "@/scripts/lib/mapIconSpriteFingerprint.mjs";

// THE PRE-DRAWN MAP ICONS ARE DRAWN FROM THE CODE THAT IS IN THE TREE.
//
// The map registers its designed icons from a sprite drawn at build time
// (components/map/canvas/iconSprite.ts). A sprite drawn from yesterday's
// artwork or yesterday's colours would still load, still decode and still pass
// the runtime colour check whenever only the drawing changed, so this file is
// what notices: it recomputes the fingerprint of everything the sprite is drawn
// FROM and holds the committed one to it. The fix for a failure here is to run
// `npm run build:map-icon-sprites` and commit what it writes.

const ROOT = process.cwd();
const SHEETS = ["main", "landmarks"] as const;

type SpriteImage = { width: number; height: number; data: Uint8Array };

describe("map icon sprite fence", () => {
  it("was drawn from the current artwork, colour recipe and theme tokens", () => {
    expect(
      manifest.fingerprint,
      "Map icon sprites are stale. Run npm run build:map-icon-sprites and commit the result.",
    ).toBe(mapIconSpriteFingerprint(ROOT));
  });

  it("hashes every theme token the icon colours read", () => {
    const read = new Set<string>();
    const tokens = new Proxy({} as Tokens, {
      get(_target, field) {
        read.add(String(field));
        return "#123456";
      },
    });
    iconTokensFor(tokens, false);
    iconTokensFor(tokens, true);
    expect([...read].sort()).toEqual(Object.keys(MAP_ICON_TOKEN_CSS_PROPERTIES).sort());
    const properties = Object.entries(MAP_ICON_TOKEN_CSS_PROPERTIES);
    const colours = new Map(properties.map(([, property], index) =>
      [property, `rgb(${index + 1}, 42, 84)`],
    ));
    const dom = new JSDOM();
    const styles = dom.window.document.createElement("span").style;
    for (const [property, colour] of colours) styles.setProperty(property, colour);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("getComputedStyle", () => styles);
    try {
      const resolved = new Map<string, unknown>();
      const live = new Proxy(readTokens(), {
        get(target, field) {
          const value = Reflect.get(target, field);
          resolved.set(String(field), value);
          return value;
        },
      });
      iconTokensFor(live, false);
      iconTokensFor(live, true);
      expect(Object.fromEntries(resolved)).toEqual(Object.fromEntries(
        properties.map(([field, property]) => [field, colours.get(property)]),
      ));
    } finally {
      vi.unstubAllGlobals();
      dom.window.close();
    }
  });
});

describe("scene icon registration", () => {
  beforeEach(() => {
    vi.resetModules();
    performance.clearMarks("pubmax:pins-visible");
    vi.stubGlobal("window", new EventTarget());
    vi.doMock("@/components/map/canvas/tokens", async (importOriginal) => {
      const original = await importOriginal<typeof import("@/components/map/canvas/tokens")>();
      return {
        ...original,
        readTokens: () => ({}),
        iconTokensFor: (_tokens: unknown, dark: boolean) => manifest.sheets.main.themes[dark ? "dark" : "light"].tokens,
        addDrawnMapIcon: (map: ReturnType<typeof fakeMap>, spec: IconSpec) => {
          const id = iconId(spec.ns, spec.key);
          if (map.hasImage(id)) map.removeImage(id);
          map.addImage(id, { drawn: true }, original.mapIconImageOptions(spec));
        },
      };
    });
  });

  afterEach(() => {
    performance.clearMarks("pubmax:pins-visible");
    vi.unstubAllGlobals();
    vi.doUnmock("@/components/map/canvas/tokens");
  });

  function fakeMap(pixelRatio = 1) {
    const images = new Map<string, { image: unknown; options: unknown }>();
    let repaints = 0;
    return {
      images,
      style: {},
      repaints: () => repaints,
      getPixelRatio: () => pixelRatio,
      hasImage: (id: string) => images.has(id),
      getImage: (id: string) => images.get(id),
      removeImage: (id: string) => images.delete(id),
      addImage: (id: string, image: unknown, options: unknown) => {
        images.set(id, { image, options });
      },
      updateImage: (id: string, image: unknown) => {
        const entry = images.get(id);
        if (entry) entry.image = image;
      },
      triggerRepaint: () => {
        repaints += 1;
      },
    };
  }

  const blank = (image: unknown) => {
    const data = (image as Partial<SpriteImage> | undefined)?.data;
    return data !== undefined && data.every((byte) => byte === 0);
  };

  function serveSprites(failedSheet?: typeof SHEETS[number], mainResponseReady?: Promise<void>) {
    const fetch = vi.fn(async (url: string) => {
      const path = new URL(url, "https://pubmaxxing.com").pathname;
      const sheet = path.endsWith("-landmarks.png") ? "landmarks" : "main";
      if (sheet === "main") await mainResponseReady;
      return sheet === failedSheet
        ? new Response("", { status: 404 })
        : new Response(new Uint8Array(readFileSync(join(ROOT, "public", path))));
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  async function loaded() {
    return import("@/components/map/canvas/iconSprite");
  }

  function revealPins() {
    performance.mark("pubmax:pins-visible");
    window.dispatchEvent(new Event("pubmax:pins-visible"));
  }

  it("loads no sheet before visible pins, then each sheet once", async () => {
    const fetch = serveSprites();
    const { registerSceneIconImages, preloadMapIconSprite, resolveMissingMapIcon } = await loaded();
    const map = fakeMap();
    const live = manifest.sheets.main.themes.light.tokens as IconTokens;
    expect(registerSceneIconImages(map as never, "light", live)).toBe("drawn");
    expect(map.images.size).toBe(43);
    expect([...map.images.values()].every((entry) => (entry.image as { drawn?: boolean }).drawn)).toBe(true);
    expect(map.hasImage("lm:clock-tower")).toBe(false);
    // Drawing an icon reads a canvas back from the GPU. While its sheet is on
    // the way, the icon holds its place with a blank of its own size instead.
    expect(resolveMissingMapIcon(map as never, "lm:clock-tower", "light")).toBe(true);
    const held = map.images.get("lm:clock-tower");
    expect(held?.image).toMatchObject({ width: 60, height: 60 });
    expect(blank(held?.image)).toBe(true);
    expect(held?.options).toEqual(
      mapIconImageOptions(MAP_ICON_SPECS.find((spec) => iconId(spec.ns, spec.key) === "lm:clock-tower")!),
    );
    expect(resolveMissingMapIcon(map as never, "unrelated:missing", "light")).toBe(false);

    // The worker module the pins wait for shares the wire with these sheets.
    preloadMapIconSprite("light");
    expect(fetch).not.toHaveBeenCalled();
    revealPins();
    await vi.waitFor(() => {
      const ready = fakeMap();
      expect(registerSceneIconImages(ready as never, "light", live)).toBe("sprite");
      expect(ready.images.size).toBe(56);
    });
    revealPins();
    preloadMapIconSprite("light");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      manifest.sheets.main.themes.light.url,
      manifest.sheets.landmarks.themes.light.url,
    ]);
    // The sheet landed: the held icon takes its pixels in place and paints.
    expect(map.images.get("lm:clock-tower")).toBe(held);
    expect(blank(held?.image)).toBe(false);
    expect(held?.image).toMatchObject({ width: 60, height: 60 });
    expect(map.repaints()).toBe(1);
    const ready = fakeMap();
    expect(resolveMissingMapIcon(ready as never, "lm:clock-tower", "light")).toBe(true);
    expect(ready.images.get("lm:clock-tower")?.image).toMatchObject({ width: 60, height: 60 });
  });
});
