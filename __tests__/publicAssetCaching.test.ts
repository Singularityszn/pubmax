import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

import mapIconSprite from "@/components/map/canvas/mapIconSprite.json";
import { resolveOpeningGround, type MapOpeningSnapshotMeta } from "@/lib/mapOpeningSnapshot";
import mapOpeningSnapshot from "@/lib/mapOpeningSnapshot.json";
import { MAPLIBRE_VERSION } from "@/lib/maplibreVendor.mjs";
import { MAPLIBRE_WORKER_URL } from "@/lib/maplibreWorkerAssets";

const REPO_ROOT = join(__dirname, "..");
const PUBLIC_DIR = join(REPO_ROOT, "public");

const EDITED_IN_PLACE_CACHE =
  "public, max-age=3600, s-maxage=31536000, stale-while-revalidate=604800";
const SHORT_EDGE_CACHE = "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400";
const REVALIDATE_CACHE = "public, max-age=0, must-revalidate";
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

type HeaderRule = {
  source: string;
  headers: Array<{ key: string; value: string }>;
  has?: Array<{ type: string; key: string; value?: string }>;
};

function configHeaders(): HeaderRule[] {
  const out = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const m = await import(process.argv[1]);" +
        "console.log(JSON.stringify(await m.default('phase-production-server').headers()));",
      join(REPO_ROOT, "next.config.mjs"),
    ],
    { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  return JSON.parse(out) as HeaderRule[];
}

const rules = configHeaders();

function matches(source: string, pathname: string): boolean {
  const token = /\/:[A-Za-z0-9_]+\*|:[A-Za-z0-9_]+\(((?:[^()]|\([^()]*\))*)\)/g;
  let pattern = "";
  let cursor = 0;
  for (let match = token.exec(source); match; match = token.exec(source)) {
    pattern += source.slice(cursor, match.index).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    pattern += match[0].endsWith("*") ? "(?:/.*)?" : `(?:${match[1]})`;
    cursor = match.index + match[0].length;
  }
  pattern += source.slice(cursor).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${pattern}$`).test(pathname);
}

function cacheControlFor(url: string): string | null {
  const { pathname, searchParams } = new URL(url, "https://pubmaxxing.com");
  let winner: string | null = null;
  for (const rule of rules) {
    if (!matches(rule.source, pathname)) continue;
    const conditionsHold = (rule.has ?? []).every(
      (condition) => condition.type === "query" && searchParams.get(condition.key),
    );
    if (!conditionsHold) continue;
    const header = rule.headers.find(
      (candidate) => candidate.key.toLowerCase() === "cache-control",
    );
    if (header) winner = header.value;
  }
  return winner;
}

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === ".DS_Store") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, acc);
    else acc.push(`/${relative(PUBLIC_DIR, full).split(sep).join("/")}`);
  }
  return acc;
}

const publicFiles = walk(PUBLIC_DIR);
const filesOutsideData = publicFiles.filter((file) => !file.startsWith("/data/"));

const LANDING_IMAGE_PATTERN = /\.(?:avif|webp|jpg)$/i;
const FIXED_ASSET_PREFIXES = ["/fonts/", "/pal/", "/sounds/"];
const FIXED_ASSET_PROBES = [
  "/fonts/example.woff2",
  "/landing/hero-thames-1600.avif",
  "/pal/circuit-robin-512.webp",
  "/pal/circuit-robin-talk-512.webp",
  "/pal/circuit-robin-talk-avatar-64.webp",
  "/sounds/pal/voice-start.mp3",
];
const FIXED_ASSETS = filesOutsideData.filter((file) =>
  FIXED_ASSET_PREFIXES.some((prefix) => file.startsWith(prefix)) ||
  (file.startsWith("/landing/") && LANDING_IMAGE_PATTERN.test(file)),
);

const VERSIONED_MAPLIBRE_DIR = /^\/vendor\/maplibre\/\d+\.\d+\.\d+[^/]*\//;
// The UK base packs sit in a folder named by a hash of the whole generation.
const UK_BASE_PREFIX = (JSON.parse(
  readFileSync(join(PUBLIC_DIR, "data", "uk_base", "manifest.json"), "utf8"),
) as { urlPrefix: string }).urlPrefix;
const CONTENT_NAMED_ASSETS = publicFiles.filter(
  (file) => VERSIONED_MAPLIBRE_DIR.test(file) || file.startsWith(UK_BASE_PREFIX),
);

const EDITED_IN_PLACE_ASSETS = filesOutsideData.filter(
  (file) =>
    !CONTENT_NAMED_ASSETS.includes(file) && (
    (file.startsWith("/landing/") && !LANDING_IMAGE_PATTERN.test(file)) ||
    file.startsWith("/vendor/") ||
    file.startsWith("/store-assets/") ||
    file.startsWith("/brand/") ||
    // npm run build:map-icon-sprites rewrites these in place.
    file.startsWith("/map-icons/") ||
    /^\/(?:icon-|apple-touch-icon|favicon)/.test(file) ||
    [
      "/theme-init.js",
      "/map-first-paint-init.js",
      "/map-opening-search.js",
      "/map-engine-boot.js",
      "/manifest.webmanifest",
    ].includes(file)),
);

const REVALIDATING_METADATA = [
  "/llms.txt",
  // IndexNow ownership key that scripts/indexnow.ts names in every submission.
  "/1cda7c088acd4a15a1da076ea463e46c.txt",
  // RFC 9116 security contact. A renewed Expires or Contact must reach
  // scanners in minutes rather than after a year of edge cache.
  "/.well-known/security.txt",
  // Both native link manifests, for the same reason: a store account's real
  // Team ID or signing fingerprint has to reach the verifier in minutes
  // rather than after a year of edge cache.
  "/.well-known/apple-app-site-association",
  "/.well-known/assetlinks.json",
];
const WORKERS = ["/sw.js", "/sw-plan-cache.js", "/sw-shelf.js", "/sw-crawl-pack.js", "/offline.html", "/offline-area.js"];

const BUILD_WRITTEN_FIXED_URLS = [
  {
    prefix: "/vendor/elevenlabs/",
    probe: "/vendor/elevenlabs/raw-audio-processor.js",
    reason: "npm run build overwrites fixed ElevenLabs AudioWorklet URLs",
  },
  {
    prefix: "/store-assets/png/",
    probe: "/store-assets/png/ios/AppIcon-1024.png",
    reason: "store export generation overwrites fixed PNG URLs",
  },
] as const;

const DELIBERATE_OMISSIONS = new Map<string, string>();

describe("public asset caching", () => {
  it("keeps fixed-URL assets reachable after a deploy", () => {
    expect(FIXED_ASSETS.length).toBeGreaterThan(0);
    for (const file of [...FIXED_ASSETS, ...FIXED_ASSET_PROBES]) {
      expect(cacheControlFor(file), file).toBe(EDITED_IN_PLACE_CACHE);
    }
  });

  it("does not classify Pub Pal pages as fixed assets", () => {
    expect(cacheControlFor("/pal")).toBeNull();
    expect(cacheControlFor("/pal/chat")).toBeNull();
  });

  it("gives files edited in place a short browser and long edge window", () => {
    expect(cacheControlFor("/data/venues_slim.json")).toBe(EDITED_IN_PLACE_CACHE);
    for (const file of EDITED_IN_PLACE_ASSETS) {
      expect(cacheControlFor(file), file).toBe(EDITED_IN_PLACE_CACHE);
    }
    expect(cacheControlFor("/map-opening-search.js?v=deploy")).toBe(EDITED_IN_PLACE_CACHE);
  });

  it("keeps crawler and platform metadata revalidating in the browser", () => {
    for (const file of REVALIDATING_METADATA) {
      expect(cacheControlFor(file), file).toBe(SHORT_EDGE_CACHE);
    }
  });

  it("keeps workers and their offline document revalidating", () => {
    for (const file of WORKERS) expect(cacheControlFor(file), file).toBe(REVALIDATE_CACHE);
  });

  it("keeps a URL that names its own content for a year", () => {
    expect(MAPLIBRE_WORKER_URL).toBe(`/vendor/maplibre/${MAPLIBRE_VERSION}/maplibre-gl-worker.mjs`);
    const atlasUrls = JSON.stringify(mapIconSprite).match(/\/map-icons\/[^"]+\?v=[0-9a-f]+/g) ?? [];
    expect(atlasUrls.length).toBeGreaterThan(0);
    const meta: MapOpeningSnapshotMeta = {
      ...mapOpeningSnapshot,
      camera: {
        ...mapOpeningSnapshot.camera,
        center: [mapOpeningSnapshot.camera.center[0]!, mapOpeningSnapshot.camera.center[1]!],
      },
    };
    const ground = resolveOpeningGround(meta, meta.camera);
    const openingUrls = ground ? [ground.light, ground.dark] : [];
    expect(openingUrls).toHaveLength(2);
    for (const url of [MAPLIBRE_WORKER_URL, ...CONTENT_NAMED_ASSETS, ...atlasUrls, ...openingUrls]) {
      expect(cacheControlFor(url), url).toBe(IMMUTABLE_CACHE);
    }
    for (const url of [
      "/vendor/maplibre/maplibre-gl-worker.mjs",
      "/map-icons/dark.png",
      "/landing/map-opening/london-dark.webp",
      "/landing/hero-thames-1600.avif?v=1",
    ]) {
      expect(cacheControlFor(url), url).toBe(EDITED_IN_PLACE_CACHE);
    }
    // A retired generation is rewritten to the current packs, so it keeps the hour.
    for (const url of ["/data/uk_base/packs/e229e760f3e7a2fd/51.500_-0.125.json", "/data/uk_base/manifest.json"]) {
      expect(cacheControlFor(url), url).toBe(EDITED_IN_PLACE_CACHE);
    }
  });

  it("never marks a fixed-URL public asset immutable", () => {
    const fixedUrlFiles = publicFiles.filter((file) => !CONTENT_NAMED_ASSETS.includes(file));
    for (const file of [...fixedUrlFiles, "/data/venues_slim.json"]) {
      expect(cacheControlFor(file) ?? "", file).not.toContain("immutable");
    }
  });

  it("gives landing text and images the same reachable browser window", () => {
    expect(cacheControlFor("/landing/ATTRIBUTION.md")).toBe(EDITED_IN_PLACE_CACHE);
    expect(cacheControlFor("/landing/hero-thames-1600.avif")).toBe(EDITED_IN_PLACE_CACHE);

    const textFiles = publicFiles.filter((file) => /\.(?:md|txt)$/i.test(file));
    for (const file of textFiles) {
      expect(cacheControlFor(file) ?? "", file).not.toContain("immutable");
    }
  });

  it("keeps every build-written fixed URL out of the immutable class", () => {
    for (const generated of BUILD_WRITTEN_FIXED_URLS) {
      const files = [
        generated.probe,
        ...filesOutsideData.filter((file) => file.startsWith(generated.prefix)),
      ];
      for (const file of new Set(files)) {
        expect(cacheControlFor(file), `${file}: ${generated.reason}`).toBe(
          EDITED_IN_PLACE_CACHE,
        );
      }
    }
  });

  it("classifies every shipped public file outside data", () => {
    const classes = [
      CONTENT_NAMED_ASSETS,
      FIXED_ASSETS,
      EDITED_IN_PLACE_ASSETS,
      REVALIDATING_METADATA,
      WORKERS,
    ];
    for (const file of filesOutsideData) {
      const memberships = classes.filter((assetClass) => assetClass.includes(file)).length;
      if (DELIBERATE_OMISSIONS.has(file)) {
        expect(memberships, `${file}: ${DELIBERATE_OMISSIONS.get(file)}`).toBe(0);
      } else {
        expect(memberships, `${file} must belong to exactly one cache class`).toBe(1);
      }
    }
    for (const [file, reason] of DELIBERATE_OMISSIONS) {
      expect(reason.trim().length, `${file} needs an omission reason`).toBeGreaterThan(0);
      expect(filesOutsideData, `${file} is no longer shipped`).toContain(file);
    }
  });

  it("leaves security headers on every path", () => {
    const everywhere = rules.filter((rule) => rule.source === "/:path*");
    const keys = everywhere.flatMap((rule) => rule.headers.map((header) => header.key));
    expect(keys).toContain("Strict-Transport-Security");
    expect(keys).toContain("X-Content-Type-Options");
  });
});
