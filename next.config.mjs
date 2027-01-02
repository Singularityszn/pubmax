import { hash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants.js";

import { crawlerAccessRules } from "./lib/crawlerAccess.mjs";
import { analyticsBuildEnv } from "./lib/analyticsAttribution.mjs";
import { LEGACY_VENUE_ROUTES, LEGACY_VENUE_SECTION_PARAM } from "./lib/legacyVenueRoutes.mjs";
import { resolveBuildStamp } from "./lib/buildInfo.mjs";
import { writeDistTsconfig } from "./scripts/lib/buildTsconfig.mjs";
import { readWorkingTreeCommitSha, requireDataRevision } from "./lib/dataRevision.mjs";
import { freshnessArtifactIncludes } from "./lib/freshnessTracing.mjs";
import { PAL_MASCOT_SIZES, PAL_MASCOT_SLUGS, PAL_MASCOT_TALK } from "./lib/palMascotAssets.mjs";
import { cdnEdgeHeaderRules, ISR_EXPIRE_SECONDS } from "./lib/cdnDocumentEdge.mjs";
import { cdnDocumentContentSecurityPolicy } from "./lib/contentSecurityPolicy.mjs";
import { MAPLIBRE_VERSION } from "./lib/maplibreVendor.mjs";
import { staticAssetHeaderSources } from "./lib/staticAssetPrefixes.mjs";
import { withdrawnHistoricRedirects } from "./lib/historicWithdrawnRedirects.mjs";
import { runtimeDataPackRouteIncludes } from "./lib/venueIndexTracing.mjs";
import { UK_PRICE_BUNDLE_FILE } from "./lib/ukPriceIndexFile.mjs";
import { UK_OSM_PUBS_FILE } from "./lib/ukOsmPubsFile.mjs";
import { VENUE_ALIAS_FILES, flattenVenueAliasChains } from "./lib/venueAliasesFile.mjs";
import { HTML_LIMITED_BOTS } from "./lib/htmlLimitedBots.mjs";
import { writeMapLibreWorkerModules } from "./scripts/lib/maplibreWorkerModules.mjs";

// Build scripts and server readers open these files on disk. Keep the slim
// map inputs and listed coverage public, but never serve the original rows.
const privatePriceSources = [
  "/data/pint_prices_app_dataset.json",
  "/data/pint_index_snapshot.json",
  "/data/pint_index/:file*",
  "/data/last_orders/london_prices.json",
  "/data/price_history/:file*",
  "/data/uk_prices/rows.json",
  "/data/ie_prices/rows.json",
  "/data/spoonme/rows.json",
  "/data/food_price_updates/:file*",
  "/data/drink_price_updates/:file*",
];

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const distDir = process.env.NEXT_DIST_DIR ?? ".next";
// Every response names the plain-text guides an AI agent should read first.
const SERVICE_DOCS = `</llms.txt>; rel="service-doc", </llms-full.txt>; rel="service-doc"`;

const mapLibreRoot = path.join(projectRoot, "public", "vendor", "maplibre");
const mapLibreBuild = path.join(mapLibreRoot, `browser-${MAPLIBRE_VERSION}.txt`);
// `next dev` serves public/ as it finds it, and a bare `next dev` skips the npm
// step that writes the MapLibre worker there. Without the worker no map draws.
if (process.env.NODE_ENV === "development") {
  writeMapLibreWorkerModules(mapLibreRoot);
}

const venueAliases = [...flattenVenueAliasChains(
  VENUE_ALIAS_FILES.flatMap((file) => Object.entries(
    JSON.parse(readFileSync(path.join(projectRoot, file), "utf8")).aliases,
  )),
)];
// Exact parameter patterns avoid adding redundant typedRoutes literals.
const legacyIdPattern = (id) => `:legacyId(${encodeURIComponent(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`;
const ledgerAliasRedirects = venueAliases.map(([from, to]) => ({
  source: `/ledger/${legacyIdPattern(from)}`,
  destination: `/pubs/${encodeURIComponent(to)}#ledger`,
  permanent: true,
}));
// A curated id that now names a UK base pub (UK_BASE_SUCCESSORS). The lookups
// behind these addresses follow an alias to another curated pub alone.
const baseSuccessorRedirects = venueAliases
  .filter(([from, to]) => to.startsWith("venue-uk-") && !from.startsWith("venue-uk-"))
  .flatMap(([from, to]) => [
    { source: `/pubs/${legacyIdPattern(from)}`, destination: `/pubs/${to}`, permanent: true },
    { source: `/bar-tab/${legacyIdPattern(from)}`, destination: `/pubs/${to}#tab`, permanent: true },
    { source: `/:door(venue|pub)/${legacyIdPattern(from)}`, destination: `/map?sel=${to}`, permanent: true },
    { source: "/map/:city*", has: [{ type: "query", key: "sel", value: from }], destination: `/map?sel=${to}`, permanent: true },
  ]);
const palMascotAssetPattern =
  "(?:" + Object.values(PAL_MASCOT_SLUGS).join("|") + ")-" +
  "(?:" + PAL_MASCOT_TALK + "-)?" +
  "(?:avatar-)?" +
  "(?:" + PAL_MASCOT_SIZES.join("|") + ")\\.(?:webp|png)";

const ukBaseManifest = JSON.parse(
  readFileSync(
    path.join(projectRoot, "public", "data", "uk_base", "manifest.json"),
    "utf8",
  ),
);
const ukBaseGeneration =
  /^\/data\/uk_base\/packs\/([a-f0-9]{16})\/$/.exec(ukBaseManifest.urlPrefix)?.[1] ?? "";

// The generation a browser may still hold a manifest for. Llandudno's pack was
// rebuilt under a new content-addressed generation and the old shard URLs went
// with it (#1015), so a stale manifest asked for files that no longer exist.
// The compatibility rewrite USED to live in proxy.ts, which meant every one of
// those requests - and every other /data request behind it - paid a Node
// function. It is a routing rule with no per-request input, so it belongs here:
// Vercel applies it at the edge and the CDN keeps serving the packs.
const LEGACY_UK_BASE_GENERATIONS = ["e229e760f3e7a2fd", "ac5c2f9df58b1e55", "ff603943b50329e4", "1312bc897c8c1f9c", "f3ccf316536edb58", "89fd352b7d436a52", "b327d17973dcb3bb", "56952aa6534df9ba", "600fed511fff5f62", "1a73ca0b0cde0bc6", "3d14465b36f17ccc", "33463f1bfdc96ab0", "64c60f44034edf1a", "3ec6e7ddb2c470d2"];

// The freshness spine reads each dataset's artifact by a path taken from
// data/freshness_registry.json AT RUNTIME (join(process.cwd(), dataset.artifact)).
// Next's file tracing only follows paths it can see statically, so it traces NONE
// of them, and whether an artifact lands in a given function is then incidental —
// it depends on which other routes Vercel happens to co-bundle into that lambda.
// /api/freshness got lucky; /api/cron/freshness-audit, isolated into its own
// function by its `maxDuration`, shipped with no artifacts at all and reported
// every field-stamped feed as "unknown" every day. Declaring the list here is the
// fix, and it is derived from the registry rather than hand-copied so a new
// dataset cannot silently go untraced. The field-stamped ones are exactly the
// ones a reader opens (lib/freshnessTracing.mjs says why the others stay out).
// __tests__/freshnessTracing.test.ts pins it.
const freshnessRegistry = JSON.parse(
  readFileSync(path.join(projectRoot, "data", "freshness_registry.json"), "utf8"),
);
const freshnessArtifacts = freshnessArtifactIncludes(freshnessRegistry);

// Every App Router entry whose local import graph reaches a module that opens
// data from a path it assembles at REQUEST time reads files Next cannot see
// statically: the city venue packs, the venue detail manifest and rows, the id
// alias map, the menu overlay, the UK place index. Discover the reader routes
// from source and the file lists from the packs' own registries
// (RUNTIME_DATA_PACKS in lib/venueIndexTracing.mjs). This makes the next reader
// self-declaring instead of another route name somebody must remember to copy
// here. Dynamic segment brackets are escaped by the discovery helper because
// these keys are picomatch globs. __tests__/venueIndexTracing.test.ts pins
// discovery, config coverage, and that no undeclared runtime-path module exists.
function buildTracingIncludes() {
  const runtimeDataPackIncludes = runtimeDataPackRouteIncludes(projectRoot);

  // A hand-written entry for a route that ALSO reads a discovered pack must merge
  // with it, never replace it: last-write-wins here would silently drop the packs
  // that route was found to open.
  function withRuntimeDataPacks(route, files) {
    return [...new Set([...(runtimeDataPackIncludes[route] ?? []), ...files])];
  }

  return {
    ...runtimeDataPackIncludes,
    "/": withRuntimeDataPacks("/", ["./public/data/venues_slim.json", "./public/data/pint_prices_app_dataset.json"]),
    "/onboarding": withRuntimeDataPacks("/onboarding", ["./public/data/venues_slim.json"]),
    "/api/diary": withRuntimeDataPacks("/api/diary", [
      "./public/data/pint_index/*.json",
      "./public/fonts/BricolageGrotesque-Bold.ttf",
      "./public/fonts/PlusJakartaSans-Medium.ttf",
      "./public/fonts/PlusJakartaSans-Bold.ttf",
    ]),
    // Every root-layout document executes the canonical pre-paint script, and
    // the map document its engine boot (components/map/MapEngineBoot.tsx).
    "/*": ["./public/theme-init.js", "./public/map-engine-boot.js"],
    // Both freshness readers need every registered artifact (see above).
    "/api/freshness": withRuntimeDataPacks("/api/freshness", freshnessArtifacts),
    "/api/cron/freshness-audit": withRuntimeDataPacks(
      "/api/cron/freshness-audit",
      freshnessArtifacts,
    ),
    // Empty London Social reads public menu observations and their named pubs.
    "/social": withRuntimeDataPacks("/social", ["./public/data/pint_prices_app_dataset.json"]),
    // No "/sitemap.xml" key: that route is PRERENDERED at build, and Next skips
    // every include glob for a statically prerendered route (its packs are read
    // from the repository at build time, so there is nothing to ship).
  };
}

// Per-deploy build id for the offline service worker (issue #32). Next loads
// this config in more than one build process. A clock-derived value therefore
// gives one output several deployment ids, which makes the browser request the
// same client chunk once per id. Use one revision supplied by the release
// environment instead. Local builds use a stable marker because no worker from
// a local build can cross into production.
// The commit this build is building. Vercel only stamps VERCEL_GIT_COMMIT_SHA
// on a build its Git integration owns, and it stamps NEITHER the build nor the
// runtime of a `vercel deploy` from a CLI, so reading it at request time made
// /api/version answer null on exactly the deploys a verifier most needs to
// identify. Ask git for the working tree instead, ONCE, here: the source is
// uploaded without its .git directory on a CLI deploy, and a build with no
// repository around it still answers honestly (null) rather than guessing.
// lib/buildInfo.mjs owns the rule; app/api/version reads the values back.
const workingTreeCommitSha = readWorkingTreeCommitSha(projectRoot);

// The same tree also names the REVISION when no release environment does, which
// is what makes a production build possible from a clean worktree with a pulled
// environment (that file carries VERCEL_GIT_COMMIT_SHA="" and no deployment id).
// lib/dataRevision.mjs owns the order and the refusal; scripts/lib/slimShards.mjs
// stamps its shard payloads from the same rule, so a build and its data cannot
// disagree about which deploy they belong to.
const swVersion = requireDataRevision(process.env, {
  workingTreeSha: workingTreeCommitSha,
});

const buildStamp = resolveBuildStamp(process.env, { workingTreeSha: workingTreeCommitSha });

// Next 16 tags framework-owned assets and navigations with this identifier,
// allowing skew protection to keep stale clients on one deployment during a
// rollout. Vercel supplies its own deployment identifier on normal Git-based
// builds, so leave that platform-owned value untouched. A prebuilt or local
// build can provide DEPLOYMENT_VERSION; otherwise use the existing build-scoped
// service-worker marker.
const deploymentId = process.env.DEPLOYMENT_VERSION ??
  (process.env.VERCEL ? undefined : swVersion);

// Content-Security-Policy is NO LONGER served from here. It moved to proxy.ts
// (Next.js 16's renamed `middleware` convention) so it can be built PER-REQUEST
// with a fresh nonce — that is the only way to drop `script-src 'unsafe-inline'`
// while still allowing Next's inline RSC bootstrap/hydration scripts (their
// sha256 differs per page and per build, so they can't be statically hashed).
// See proxy.ts for the full policy + the per-directive rationale (img-src
// allowlist, connect-src tiles/supabase/wss, style-src 'unsafe-inline' for
// MapLibre, worker/child blob:, etc.). All the OTHER security headers below
// (HSTS, nosniff, XFO, Permissions-Policy, COOP, Referrer) stay here on
// `/:path*`; only the CSP moved. Trade-off: the per-request nonce forces
// dynamic rendering (no static generation / ISR / PPR) on every route except
// the public documents named in proxy.ts's CDN_CACHED_DOCUMENT_PATHS and
// CDN_CACHED_DOCUMENT_ROUTES, which take `script-src 'unsafe-inline'` in
// exchange for a CDN copy.

// Baseline security headers on every response.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // The app legitimately uses the camera (Pint Drop composer), geolocation
  // ("pubs near me" / nearest-venue), and microphone (Pub Pal voice) on its
  // own origin; everything else denied.
  {
    key: "Permissions-Policy",
    value: "camera=(self), geolocation=(self), microphone=(self), payment=(), usb=()",
  },
  // Isolate our top-level browsing context (defence-in-depth against cross-origin
  // popup / XS-Leak attacks). Safe here: Google OAuth uses a redirect flow, not a
  // window.opener popup, so COOP doesn't break sign-in.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

// Public assets without a content version need a modest browser window and a
// year at the edge, which Vercel purges on every deploy. A changed asset must
// not stay pinned in a browser that no deploy can reach.
const UNHASHED_PUBLIC_ASSET_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=31536000, stale-while-revalidate=604800";

// Crawler and platform metadata always revalidate in browsers. The edge keeps
// a short window and may serve stale while it refreshes.
const SHORT_EDGE_PUBLIC_ASSET_CACHE_CONTROL =
  "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400";

// A worker script and the document it falls back to are the two files that may
// never outlive the deploy that shipped them: a stale service worker keeps
// serving a retired app shell from its own cache, which no CDN purge can
// reach. They revalidate on every request. (components/OfflineReady.tsx also
// registers /sw.js under a per-deploy ?v=, so this is the second line.)
const WORKER_CACHE_CONTROL = "public, max-age=0, must-revalidate";
const HASHED_STATIC_CACHE_CONTROL = "public, max-age=31536000, immutable";

/** One header rule: `source` takes `Cache-Control: value`. */
const cacheRule = (source, value) => ({
  source,
  headers: [{ key: "Cache-Control", value }],
});

// CORS policy (deliberate): we set NO `Access-Control-Allow-Origin` header. Vercel's
// CDN attaches `Access-Control-Allow-Origin: *` to PUBLIC static/prerendered assets
// only (HTML, /_next/static/*, /data/*.json) — that is safe: the content is already
// world-readable and there is NO `Access-Control-Allow-Credentials` anywhere, so a
// cross-origin credentialed read is impossible (and `* + credentials` is spec-illegal).
// Our dynamic /api/* routes return no CORS headers, so cross-origin browser reads/writes
// of app data are blocked. RULE: never add `Access-Control-Allow-Origin` or
// `Access-Control-Allow-Credentials` to an /api/* route; if one ever truly needs CORS,
// scope it per-route to trusted origins only (+ `Vary: Origin`).
// __tests__/corsPolicy.test.ts enforces this.

/** @type {import('next').NextConfig} */
const nextConfig = {
  deploymentId,
  // A cold menu read can stream the canonical link after </head>.
  htmlLimitedBots: HTML_LIMITED_BOTS,
  typescript: {
    tsconfigPath: "./tsconfig.build.json",
    // build:vercel checks the same project with native TypeScript after next typegen.
    // A direct Vercel build still needs the built-in check. CI checks local builds.
    ignoreBuildErrors: !process.env.VERCEL || process.env.npm_lifecycle_event === "build:vercel",
  },
  // Checks next/link hrefs and router.push/replace/prefetch against the App
  // Router. A string built at runtime is typed `Route` where it is built, never
  // at the link. `npm run typecheck` runs `next typegen` so tsc sees the types.
  typedRoutes: true,
  // Don't advertise the framework/version on dynamic responses.
  poweredByHeader: false,
  // How long the CDN may serve a stale ISR page while it renders a fresh one.
  // Next's default is a year, and /today served a copy 38 minutes old as
  // STALE (SEO audit #2126, finding 3). A per-route expire needs
  // cacheComponents, so this is one GLOBAL value (captain, 30 Oct 2026).
  // Next sends `s-maxage=<revalidate>, stale-while-revalidate=<expire -
  // revalidate>`, and no stale window when the two are equal. With 3900, the
  // hourly routes get a 5-minute stale window.
  // These are the windows the header asks for, not a promise about age: a
  // regeneration that fails can leave older content in place for longer.
  expireTime: ISR_EXPIRE_SECONDS,
  distDir,
  images: {
    qualities: [75, 78],
    // Serve AVIF first (then WebP) for every next/image. Next negotiates by
    // Accept header; the source JPEGs stay the fallback. The landing
    // photographs of London do NOT come through here: they are pre-encoded at
    // both widths and both formats and served as a plain <picture>
    // (components/landing/LandingPhoto.tsx says why).
    formats: ["image/avif", "image/webp"],
  },
  // The browser's MapLibre is one native module that the map document can
  // start first (lib/maplibreEngine.ts). The server keeps the package.
  turbopack: {
    root: projectRoot,
    resolveAlias: {
      "maplibre-gl": { browser: "./lib/maplibreEngine.ts" },
      "@/lib/bundledVenueAliases": { browser: "./lib/bundledVenueAliases.browser.ts" },
    },
  },
  webpack(config, { isServer }) {
    if (!isServer) {
      config.resolve.alias["maplibre-gl$"] = path.join(projectRoot, "lib/maplibreEngine.ts");
      config.resolve.alias["@/lib/bundledVenueAliases$"] = path.join(projectRoot, "lib/bundledVenueAliases.browser.ts");
      // Every browser that can import the engine module has async functions.
      (config.ignoreWarnings ??= []).push({ module: /lib\/maplibreEngine\.ts$/, message: /topLevelAwait/ });
    }
    return config;
  },
  experimental: {
    // Leave `inlineCss` off. A prerendered page then carries its CSS as <style>
    // and a page rendered per request links the same file. React crashes with
    // error 137 when both forms meet in one navigation (vercel/next.js#102946).
    preloadEntriesOnStart: false,
    turbopackChunking: {
      minChunkSize: 200_000,
      maxChunkCountPerGroup: 4,
      maxMergeChunkSize: 1_000_000,
      generateComponentChunks: true,
    },
    // Next's route-aware compiler API uses the TypeScript 6 `typescript` package.
    // npm run typecheck separately calls TypeScript 7's native CLI explicitly.
    useTypeScriptCli: false,
    // How long the CLIENT router may reuse a route it already holds.
    //
    // Dynamic routes would otherwise use Next's default zero reuse window.
    // Safety conditions and the /admin document-guard exception live in
    // docs/rules/app-proxy-csp-caching-and-file-tracing.md (Router Cache).
    //
    // The number is chosen against what these documents actually carry: a day
    // greeting, a quiet-pint window, a service-day boundary, bundled sourced
    // data. The sharpest thing on any of them is an HOUR boundary, and
    // everything that really moves (listings, prices, profiles, follow edges)
    // arrives through client API reads. Three minutes is therefore long
    // enough to cover a real excursion — leave Tonight, open the map, read a
    // pub, come back — and short enough that an hour-boundary document is never
    // wrong by much. A shorter window looks fine in a trace and expires exactly
    // when a drinker actually returns. `static` stays at Next's default.
    staleTimes: { dynamic: 180, static: 300 },
    // Lets app/admin/page.tsx call unauthorized() so an anonymous GET is a
    // real 401 with the token form, not a 200 console shell. Nothing else
    // calls unauthorized() or forbidden().
    authInterrupts: true,
  },
  env: {
    // See swVersion above — SW cache-busting build id.
    NEXT_PUBLIC_SW_VERSION: swVersion,
    // The browser needs the same redirects as the server, without the retirement records.
    NEXT_PUBLIC_VENUE_ALIASES: JSON.stringify(venueAliases),
    // Names the MapLibre worker directory (lib/maplibreWorkerAssets.ts).
    NEXT_PUBLIC_MAPLIBRE_VERSION: MAPLIBRE_VERSION,
    NEXT_PUBLIC_MAPLIBRE_BUNDLE: existsSync(mapLibreBuild) ? readFileSync(mapLibreBuild, "utf8") : "",
    // Inlined at build time and read back by app/api/version. Next replaces a
    // STATIC `process.env.NAME` member expression with the literal, so the
    // route must read these by name and never through a variable key.
    PUBMAX_BUILD_COMMIT_SHA: buildStamp.commitSha ?? "",
    PUBMAX_BUILD_COMMIT_SHA_SOURCE: buildStamp.commitShaSource ?? "",
    PUBMAX_BUILD_TIME: buildStamp.builtAt,
    // Which lane an analytics event came from. Decided HERE because VERCEL_ENV
    // reaches no browser bundle, so a build-time answer is the only one both
    // transports can read. lib/analyticsAttribution.mjs owns the rule.
    ...analyticsBuildEnv(process.env),
    // ConsentAwareVercelAnalytics and ConsentAwareVercelSpeedInsights read
    // process.env.VERCEL to skip Vercel scripts outside a Vercel deployment;
    // inlined at build like other env entries here.
    VERCEL: process.env.VERCEL ?? "",
  },
  skipTrailingSlashRedirect: true,
  async rewrites() {
    // beforeFiles, so the compatibility path is answered by the rule rather
    // than by whether a file happens to be absent. Both the source and the
    // destination sit under /data, so the `/data/:path*` cache-control rule in
    // headers() below still applies: headers match the address the reader
    // asked for.
    return {
      beforeFiles: [
        // Include static map packs without sending normal asset traffic through the proxy.
        ...crawlerAccessRules,
        ...Object.entries(LEGACY_VENUE_ROUTES).map(([route, section]) => ({
          source: `/${route}/:id`,
          destination: `/pubs/:id?${LEGACY_VENUE_SECTION_PARAM}=${section}`,
        })),
        ...(ukBaseGeneration ? LEGACY_UK_BASE_GENERATIONS.map((generation) => ({
              source: `/data/uk_base/packs/${generation}/:shard(\\d+\\.\\d+_-?\\d+\\.\\d+\\.json)`,
              destination: `/data/uk_base/packs/${ukBaseGeneration}/:shard`,
            })) : []),
        ...privatePriceSources.map((source) => ({ source, destination: "/_unrouted" })),
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  async redirects() {
    // Social owns posts and public pub discovery. Retired route families go
    // straight to their canonical Social surface with no redirect chain.
    return [
      // Cold ISR redirects can emit Location twice. Resolve bundled aliases
      // before rendering so service-worker navigation receives one destination.
      ...ledgerAliasRedirects,
      ...baseSuccessorRedirects,
      { source: "/index", destination: "/", permanent: true },
      { source: "/contact", destination: "/help", permanent: true },
      { source: "/faq", destination: "/help", permanent: true },
      { source: "/safety", destination: "/help", permanent: true },
      { source: "/map/uk", destination: "/map?uk=1", permanent: true },
      { source: "/map/uk/1", destination: "/map?uk=1", permanent: true },
      { source: "/webmcp", destination: "/pal", permanent: true },
      { source: "/dog-of-the-week", destination: "/wall", permanent: true },
      { source: "/press", destination: "/pint-index", permanent: true },
      { source: "/pint-index/2026-06", destination: "/pint-index", permanent: true },
      { source: "/plan/create", destination: "/plan", permanent: false },
      { source: "/tools", destination: "/plan#compare-pubs", permanent: true },
      { source: "/guinness-index", destination: "/drink/guinness", permanent: true },
      { source: "/soft-drinks-and-water", destination: "/map?drink=soft-drink", permanent: true },
      // The www -> apex host redirect lives in vercel.json, not here. `next
      // typegen` turns every source in this list into a typedRoutes route and
      // ignores `has`, so a host-conditioned "/:path*" became a root catch-all
      // that let a link to any missing page pass the typecheck.
      // __tests__/wwwHostRedirect.test.ts pins both halves.
      { source: "/feed", destination: "/social", permanent: true },
      { source: "/feed/:path*", destination: "/social", permanent: true },
      { source: "/we-are-out", destination: "/u/you", permanent: true },
      { source: "/stories", destination: "/social", permanent: true },
      { source: "/stories/:path*", destination: "/social", permanent: true },
      { source: "/discover", destination: "/social?tab=discover", permanent: true },
      { source: "/discover/:path*", destination: "/social?tab=discover", permanent: true },
      { source: "/drinks", destination: "/social?tab=discover", permanent: true },
      { source: "/drinks/:path*", destination: "/social?tab=discover", permanent: true },
      // The You surface lives at /u/you (the nav points there); the bare /you
      // path had no route and 404'd on shared links. A permanent (308) redirect
      // sends it to the canonical profile route.
      { source: "/you", destination: "/u/you", permanent: true },
      // Chats keep the card address of an old Bar Tab link.
      { source: "/bar-tab/:id/opengraph-image", destination: "/api/pint-card?v=3&venue=:id", permanent: true },
      // Landing still says "Our story"; keep the old paths as aliases.
      { source: "/our-story", destination: "/about", permanent: true },
      { source: "/story", destination: "/about", permanent: true },
      // The product calls it Pub Pal, so people type the long form. The page
      // lives at /pal; without these the vanity link 404'd (site review,
      // 18 Oct 2026).
      { source: "/pub-pal", destination: "/pal", permanent: true },
      ...withdrawnHistoricRedirects(),
      { source: "/pub-pal/:path*", destination: "/pal/:path*", permanent: true },
      { source: "/pubpal", destination: "/pal", permanent: true },
      // Names people type for pages that live elsewhere (live walk F21,
      // 30 Oct 2026). Temporary, so a real page can take the path later.
      { source: "/data-credits", destination: "/credits", permanent: false },
      { source: "/memories", destination: "/u/you#night-memories", permanent: false },
      { source: "/crews", destination: "/social", permanent: false },
      { source: "/coffee", destination: "/map?drink=coffee", permanent: false },
      { source: "/gardens", destination: "/map?garden=1", permanent: false },
      // The Spoons value ranking lives at /spoons-value; the Pint Drop door
      // opens on /map (live walk, 1 Dec 2026).
      { source: "/spoons", destination: "/spoons-value", permanent: false },
      { source: "/log", destination: "/map?log=1", permanent: false },
      // Reuse the Pal's year instead of adding a separate public page.
      { source: "/year-in-pints", destination: "/pal#year-in-pints", permanent: false },
      // Account names people type. Temporary, so a real page can take the path later.
      { source: "/signup", destination: "/login", permanent: false },
      { source: "/join", destination: "/login", permanent: false },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/:path*", headers: [{ key: "Link", value: SERVICE_DOCS }] },
      // A pub link into the map (/map?sel=<venue>) still opens the pub's sheet
      // for a person, but a crawler indexes the pub's own page instead. A later
      // Link rule replaces an earlier one, so the service docs are repeated here.
      ...["/map", "/map/:city"].map((source) => ({
        source,
        has: [{ type: "query", key: "sel", value: "(?<venue>venue-[A-Za-z0-9_-]+)" }],
        headers: [
          { key: "X-Robots-Tag", value: "noindex, follow" },
          {
            key: "Link",
            value: [
              `<https://pubmaxxing.com/pubs/:venue>; rel="canonical"`,
              SERVICE_DOCS,
            ].join(", "),
          },
        ],
      })),
      // Invite capabilities can pass through each account door in the query.
      ...["/add/:path*", "/login", "/u/you", "/auth/callback"].map((source) => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      })),
      // The CDN documents answer with no function in front on the canonical
      // host (lib/cdnDocumentEdge.mjs), so their Content-Security-Policy ships
      // here: the same builder proxy.ts calls (lib/contentSecurityPolicy.mjs),
      // with 'unsafe-inline' in the nonce slot exactly as the proxy sent it, and
      // read from the build's env, which on Vercel is the runtime's env. Each
      // rule is held off the queries the proxy still answers, so a request takes
      // its policy from exactly one place. `__tests__/cdnDocumentEdge.test.ts`
      // holds this header equal to securityProxy's answer for the same path.
      ...cdnEdgeHeaderRules(cdnDocumentContentSecurityPolicy(process.env)),
      // Next's response writer retains configured headers before route headers.
      // Override the baseline only for the two fixed native callback modes.
      {
        source: "/auth/callback",
        has: [{ type: "query", key: "native", value: "ios-(email-)?pkce" }],
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      // Preview and development deploys must never be indexed, and the static
      // asset prefixes no longer pass through proxy.ts, which is where
      // applyNonProductionRobotsTag used to stamp them. Keep the header by a
      // static rule instead of a function: VERCEL_ENV is known at build, so a
      // production build emits no rule at all and app/robots.ts still stands
      // alone. lib/staticAssetPrefixes.mjs owns which prefixes those are.
      ...(process.env.VERCEL_ENV === "production"
        ? []
        : staticAssetHeaderSources().map((source) => ({
            source,
            headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
          }))),
      {
        // Easter egg, deliberately kept out of `securityHeaders` so that list
        // stays purely load-bearing. Nothing reads this header and nothing
        // should ever start: it is a nod to anyone poking about in the Network
        // tab, in the tradition of X-Clacks-Overhead. Safe to delete.
        source: "/:path*",
        headers: [{ key: "x-last-orders", value: "23:00" }],
      },
      {
        // Fixed-URL public assets take one browser hour, one edge year and
        // stale-while-revalidate. Crawler metadata uses a short edge window.
        // Workers and offline.html always revalidate. /og.png keeps the header
        // set by its route.
        //
        // The Apple universal-links manifest has no extension, so Next would
        // otherwise serve it as application/octet-stream. Apple's CDN requires
        // application/json. Content + TEAMID placeholder: docs/CAPACITOR_WRAP.md.
        source: "/.well-known/apple-app-site-association",
        headers: [
          { key: "Content-Type", value: "application/json" },
          { key: "Cache-Control", value: SHORT_EDGE_PUBLIC_ASSET_CACHE_CONTROL },
        ],
      },
      {
        // Android's App Links verifier reads this file to decide whether the
        // binary may open pubmaxxing.com links, and it re-reads it on install
        // and on update. The extension already earns application/json, so the
        // only thing owed here is the same SHORT edge window its Apple twin
        // takes: a fingerprint added on the weekend must reach the verifier in
        // minutes rather than sitting behind a year of edge cache.
        // Content + fingerprint placeholder: docs/CAPACITOR_WRAP.md.
        source: "/.well-known/assetlinks.json",
        headers: [
          { key: "Content-Type", value: "application/json" },
          { key: "Cache-Control", value: SHORT_EDGE_PUBLIC_ASSET_CACHE_CONTROL },
        ],
      },
      {
        // The pub-price dataset is ~6 MB and effectively static between deploys.
        // These files live in public/ so their URLs are fixed and UNHASHED, and
        // several fetch sites (PubMapCanvas tfl_lines) live
        // in files this change can't touch — so we CANNOT append a ?v= cache
        // buster, which means `immutable` is unsafe (a returning browser could
        // pin stale prices across a deploy with no way to bust it).
        //
        // Instead we lean on the CDN, which Vercel purges automatically on every
        // deploy: s-maxage is pushed to a full year so the edge serves these from
        // cache (near-instant TTFB) between deploys, while the browser max-age
        // stays modest (1h) so a returning client still revalidates and picks up
        // fresh data without a hard block. stale-while-revalidate widens the
        // window in which a stale-but-instant response is served while a fresh
        // copy is fetched in the background. Net: big edge-cache TTFB win, zero
        // added staleness risk vs. the previous header.
        source: "/data/:path*",
        headers: [
          { key: "Cache-Control", value: UNHASHED_PUBLIC_ASSET_CACHE_CONTROL },
        ],
      },
      // The current UK base generation is a folder named by a hash of every
      // file in it (scripts/lib/atomicDirectoryPublish.mjs), so its packs never
      // change. Any other generation keeps the hour: those in
      // LEGACY_UK_BASE_GENERATIONS are rewritten above to the current content.
      ...(ukBaseGeneration
        ? [cacheRule(`/data/uk_base/packs/${ukBaseGeneration}/:file*`, HASHED_STATIC_CACHE_CONTROL)]
        : []),
      cacheRule("/_next/static/:path*", HASHED_STATIC_CACHE_CONTROL),
      cacheRule("/landing/:path*", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/vendor/:path*", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/store-assets/:path*", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/:icon(icon-.*\\.png)", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/:icon(icon-.*\\.svg)", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/:icon(apple-touch-icon.*\\.png)", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/:icon(favicon.*)", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/brand/:path*", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule(
        "/:boot(theme-init\\.js|map-first-paint-init\\.js|map-opening-search\\.js|map-engine-boot\\.js)",
        UNHASHED_PUBLIC_ASSET_CACHE_CONTROL,
      ),
      cacheRule("/manifest.webmanifest", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/fonts/:path*", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      cacheRule("/sounds/:path*", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      // The map's pre-drawn icon atlases. npm run build:map-icon-sprites writes
      // them at fixed URLs, and the canvas asks with a ?v= of the PNG's own
      // hash, so a redrawn atlas is a new URL to every browser.
      cacheRule("/map-icons/:path*", UNHASHED_PUBLIC_ASSET_CACHE_CONTROL),
      // A URL that names its own content never changes, so the browser keeps
      // it for a year. The MapLibre worker directory names the MapLibre
      // version (lib/maplibreVendor.mjs). The canvas asks for an icon atlas,
      // and the map document for its opening picture, with ?v= set to a hash
      // of the file's bytes. The same path without ?v= keeps the hour above.
      cacheRule(
        "/vendor/maplibre/:version(\\d+\\.\\d+\\.\\d+[^/]*)/:file*",
        HASHED_STATIC_CACHE_CONTROL,
      ),
      {
        ...cacheRule("/map-icons/:path*", HASHED_STATIC_CACHE_CONTROL),
        has: [{ type: "query", key: "v" }],
      },
      {
        ...cacheRule("/landing/map-opening/:path*", HASHED_STATIC_CACHE_CONTROL),
        has: [{ type: "query", key: "v" }],
      },
      cacheRule(
        "/pal/:asset(" + palMascotAssetPattern + ")",
        UNHASHED_PUBLIC_ASSET_CACHE_CONTROL,
      ),
      cacheRule("/llms.txt", SHORT_EDGE_PUBLIC_ASSET_CACHE_CONTROL),
      // IndexNow ownership key (scripts/indexnow.ts). A rotated key must reach
      // search engines in minutes, like the other crawler metadata.
      cacheRule("/1cda7c088acd4a15a1da076ea463e46c.txt", SHORT_EDGE_PUBLIC_ASSET_CACHE_CONTROL),
      // RFC 9116 security contact. Its Expires and Contact can change between
      // deploys, so it revalidates like the other crawler metadata.
      cacheRule("/.well-known/security.txt", SHORT_EDGE_PUBLIC_ASSET_CACHE_CONTROL),
      // Declared AFTER the asset rules on purpose: a later matching rule wins,
      // so a worker can never inherit the year-long edge window above.
      cacheRule("/:worker(sw\\.js|sw-plan-cache\\.js|sw-shelf\\.js|sw-crawl-pack\\.js)", WORKER_CACHE_CONTROL),
      ...privatePriceSources.map((source) => cacheRule(source, "no-store")),
      cacheRule("/offline.html", WORKER_CACHE_CONTROL),
      cacheRule("/offline-area.js", WORKER_CACHE_CONTROL),
      // Headers match the original asset path, even when it rewrites to a 403.
      ...crawlerAccessRules.map(({ source, has }) => ({
        source, has, headers: [{ key: "Cache-Control", value: "no-store" }],
      })),
    ];
  },
};

export default function configure(phase) {
  const readsBuildTsconfig = phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER;
  return {
    ...nextConfig,
    ...(readsBuildTsconfig
      ? { typescript: { ...nextConfig.typescript, tsconfigPath: writeDistTsconfig(projectRoot, distDir, "tsconfig.build.json") } }
      : {}),
    ...(phase === PHASE_PRODUCTION_BUILD ? {
      // Bind the small London lookup to the raw pack this build actually ships.
      env: {
        ...nextConfig.env,
        PUBMAX_UK_OSM_DIGEST: hash("sha256", readFileSync(path.join(projectRoot, UK_OSM_PUBS_FILE))),
      },
      outputFileTracingIncludes: buildTracingIncludes(),
      // Functions open the price index instead. Some routes trace all of public/data.
      outputFileTracingExcludes: { "/*": [`./${UK_PRICE_BUNDLE_FILE}`] },
    } : {}),
  };
}
