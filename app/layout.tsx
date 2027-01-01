import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import localFont from "next/font/local";
import ConsentAwareVercelAnalytics from "@/components/ConsentAwareVercelAnalytics";
import ConsentAwareVercelSpeedInsights from "@/components/ConsentAwareVercelSpeedInsights";
import "./root-shell.css";
import { PlanMapNavigationProvider } from "@/components/nav/PlanMapNavigation";
import MobileTabBar, {
  MobileTabBarClearanceFallback,
} from "@/components/nav/MobileTabBar";
import DeferredShellExtras from "@/components/DeferredShellExtras";
import PalVoiceHost from "@/components/pubpal/PalVoiceHost";
import ClientErrorReporter from "@/components/ClientErrorReporter";
import OfflineReady from "@/components/OfflineReady";
import { AuthProvider } from "@/components/auth/AuthProvider";
import CommandPaletteProvider from "@/components/command/CommandPaletteProvider";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { siteJsonLd } from "@/lib/siteJsonLd";
import { SITE_PRODUCT_DESCRIPTION } from "@/lib/siteProductCopy";
import JsonLd from "@/components/seo/JsonLd";
import { serializeInlineScriptJson } from "@/lib/inlineScriptJson";
import EntryBootStamp from "@/components/native/EntryBootStamp";
import ThemeAttribute from "@/components/ThemeAttribute";
import A2HSTracking from "@/components/A2HSTracking";
import PosthogPageviews from "@/components/PosthogPageviews";
import PosterLandingAnalytics from "@/components/PosterLandingAnalytics";
import SkipLink from "@/components/a11y/SkipLink";
import ServiceNoticeBanner from "@/components/notice/ServiceNoticeBanner";
import SplashAperture from "@/components/splash/SplashAperture";
import DeploymentSkewRecovery from "@/components/DeploymentSkewRecovery";
import RestoredAccountReload from "@/components/auth/RestoredAccountReload";
import FaceHoldRelease from "@/components/FaceHoldRelease";
import NightFallGate from "@/components/wild/NightFallGate";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV } from "@/lib/socialLaunch";
import { SocialFriendsLaunchProvider } from "@/lib/useSocialFriendsLaunch";
import { BROWSER_BAR_THEME_COLORS } from "@/lib/browserBarColor";
import { listEnabledCityIds } from "@/lib/cities";
import { openingGround } from "@/lib/mapOpeningGround";
import { MAP_RESUME_MAX_AGE_MS } from "@/lib/mapResumeLimits";
import { readThemeInitSource } from "@/lib/themeInit.server";
import { MAP_LINK_TAG } from "@/lib/mapLinkTags";

const themeInitSource = readThemeInitSource();
const themeEntryCityIds = listEnabledCityIds().join(" ");

// Site-wide structured data (Wave S1.3). WebSite + Organization graph lives in
// lib/siteJsonLd.ts so tests and the layout share one emitter.

// Speculation rules for the prerender candidates documented at the <script>
// below. Hoisted to module scope so the block is a rendered constant rather
// than an object literal built inside JSX, and so the emitted body goes through
// the one hardened inline-script serializer with every other <script> we write.
const SPECULATION_RULES = {
  prerender: [
    {
      source: "list",
      /* Social owns the chronological and public discovery surfaces. */
      urls: ["/crawls", "/social?tab=discover"],
      eagerness: "moderate",
    },
    {
      where: {
        href_matches: "/borough/*",
      },
      eagerness: "moderate",
    },
  ],
};

// The display and body faces live in app/brand-faces.css, and every stack is a
// token in app/globals.css. Only the data face is wired here:
//  - data: JetBrains Mono — tabular, ticket/till-stamp character for prices,
//    the price stamp, and other numeric readouts. Deliberately NOT the body
//    face, so a price reads as "stamped", not just bolded text.
// It is optional and not preloaded, so it never swaps in late.
// https://www.w3.org/TR/css-fonts-4/#valdef-font-face-font-display-optional
//
// Vendored, not fetched. next/font/google rewrites each face's file URL into a
// query that Turbopack must parse as exactly one entry, and on 4 Oct 2026 this
// face failed that parse on hosted CI builds ("next/font/google queries have
// exactly one entry"), so a build could die on Google's answer. The file is the
// latin one Google served for both weights (v24), so the bytes do not change.
const dataMono = localFont({
  // Google served one variable file for 400 and for 700 and declared two
  // faces on it. Two faces again, not one 400-700 range: a range would draw
  // the 550 shorthands at 550, while a 700 face clamps them to 700 as before.
  src: [
    { path: "./_fonts/JetBrainsMono-latin-wght-400-700.woff2", weight: "400", style: "normal" },
    { path: "./_fonts/JetBrainsMono-latin-wght-400-700.woff2", weight: "700", style: "normal" },
  ],
  // next/font/local names its faces after this const ("dataMono") unless told
  // otherwise, but the :root token in app/globals.css asks for "JetBrains Mono",
  // the family next/font/google declared. Unnamed, no face matched and every
  // numeral painted in the system monospace.
  declarations: [{ prop: "font-family", value: "JetBrains Mono" }],
  variable: "--font-data",
  display: "optional",
  // NOT preloaded, like the display and body faces. next/font preloads every
  // declared face from the document head, so this one cost a request and its
  // bytes on the critical path of all 35 budgeted routes while no route paints
  // its largest element in it: it is the price stamp and the numerals, and the
  // map draws its own glyphs. Measured on the Avrea runner, /pubs asked 69
  // requests against a ceiling of 68 and /map painted at 952 ms against 900,
  // both as medians of five samples rather than jitter.
  preload: false,
  // The metric-matched fallback is the exact face next/font/google generated
  // for this family (app/globals.css, "JetBrains Mono Fallback"). Recomputing
  // it from the vendored file moved size-adjust from 134.59% to 131.49%, which
  // would shift every numeral that paints in fallback.
  adjustFontFallback: false,
  fallback: ["JetBrains Mono Fallback"],
  // 400 for un-weighted var(--font-data) consumers (globals.css .font-data, the
  // venue price story), which would otherwise render a synthesised
  // faux-bold-adjacent fallback, and 700 for the stamped and emphasis numerals.
  //
  // 500 is gone because nothing can reach it. CSS picks the nearest available
  // weight, and for a target ABOVE 500 it searches upward first, so every
  // stamped rule in the tree - the 550 shorthands on the landing, the legal
  // pages and the drop strip, and the 600/640/650 ones in Pub Pal chat - lands
  // on 700 already. Only an exact 500, or a target in (400, 500], could have
  // used it, and no shipped rule asks for either.
});

// No party accent (Bungee) webfont is loaded on any route: the vibe chips were
// its last consumer and left the face on 2026-08-18, so the party-accent token
// is gone from the app and no route pays for a display font nothing draws.
// Share cards still stamp Bungee, from the vendored TTF satori reads
// (lib/ogBrand.tsx), which no browser downloads.

const SITE_TITLE = "PUBMAXX: UK and Ireland pub map and drink prices";

export const metadata: Metadata = {
  // Single-owner production origin (lib/siteUrlConfig.mjs). Relative
  // alternates.canonical on every indexable page resolve here, so a preview
  // host cannot advertise itself as the product URL.
  metadataBase: new URL(PRODUCTION_SITE_ORIGIN),
  // Large image previews in search results; without this Google caps result
  // thumbnails at the small default and often shows none at all.
  robots: {
    index: true,
    follow: true,
    "max-image-preview": "large",
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
    },
  },
  title: {
    default: SITE_TITLE,
    template: "%s | PUBMAXX",
  },
  description: SITE_PRODUCT_DESCRIPTION,
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    // The iOS half of the manifest's `short_name`: this is the label under the
    // Home Screen icon, so it must read the same as the installed name Android
    // takes from public/manifest.webmanifest. The document TITLES below are a
    // separate question and stay as they are.
    title: "PUBMAXX",
    statusBarStyle: "black-translucent",
  },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_PRODUCT_DESCRIPTION,
    url: PRODUCTION_SITE_ORIGIN,
    siteName: "PUBMAXX",
    type: "website",
    images: [
      {
        url: "/og.png?v=20261230-uk-ireland",
        width: 1200,
        height: 630,
        alt: "PUBMAXX nightlife map and planner",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_PRODUCT_DESCRIPTION,
    images: ["/og.png?v=20261230-uk-ireland"],
  },
  icons: {
    // Keep the browser artwork separate from the install icons in the manifest.
    shortcut: "/favicon.ico?v=3",
    icon: [
      { url: "/favicon.ico?v=3", type: "image/x-icon", sizes: "48x48" },
      { url: "/favicon-96.png", type: "image/png", sizes: "96x96" },
      { url: "/favicon-x.svg?v=3", type: "image/svg+xml", sizes: "any" },
    ],
    // iOS Safari requires a raster apple-touch-icon (SVG is ignored) and takes
    // no `media`: whatever this URL holds is the Home Screen icon in every
    // appearance. It is the LIGHT tile. See docs/BRAND_MARK.md "What iOS
    // honours" for what the Tinted Home Screen appearance then does to it.
    apple: [{ url: "/apple-touch-icon-v2.png", type: "image/png", sizes: "180x180" }],
  },
};

// The browser bar matches the page under it: the light page floor by day and
// the dark one by night (lib/browserBarColor.ts). viewport-fit=cover for
// standalone PWA / notched phones. interactive-widget=resizes-content makes
// the Android keyboard shrink the layout viewport, so a composer pinned to
// its foot sits above the keys rather than behind them (design plan step
// 0.6). iOS ignores it, and lib/keyboardInset.ts still lifts a pinned
// composer there; lib/softKeyboard.ts reads either shape as a keyboard.
export const viewport: Viewport = {
  themeColor: BROWSER_BAR_THEME_COLORS,
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({
  children,
  modal,
}: Readonly<{
  children: React.ReactNode;
  /** An intercepted route's sheet over the current page (app/@modal). */
  modal?: React.ReactNode;
}>) {
  // Per-request CSP nonce (set by proxy.ts). Stamped onto our inline
  // speculation-rules block below — inline speculation rules are gated by
  // script-src, so under the nonce policy they need the nonce to be honoured.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const socialFriendsLaunchEnabled = isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV]);
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={dataMono.variable}
    >
      <head>
        {/* Perf (mobile map budget): the WebGL basemap streams its vector tiles,
            glyphs and sprite from tiles.openfreemap.org (see
            components/map/canvas/tokens.ts). That cross-origin handshake
            (DNS + TCP + TLS ≈ 1 RTT each on 4G) otherwise doesn't begin until
            MapLibre boots AFTER the ~4 MB map chunk parses — serialising the two
            slowest things on the critical path. Opening the connection during
            initial HTML parse lets the tile fetch fire the instant the style
            loads, shaving that round-trip off first-tile-paint. Cheap and
            harmless on non-map routes (browsers drop an unused preconnect after
            ~10s); dns-prefetch is the fallback for engines that ignore
            preconnect. crossOrigin is required — tile/glyph requests are CORS. */}
        <link
          rel="preconnect"
          href="https://tiles.openfreemap.org"
          crossOrigin="anonymous"
        />
        <link rel="dns-prefetch" href="https://tiles.openfreemap.org" />
        {/* Execute the canonical native-entry, theme, view and splash decisions
            before paint, without another parser-blocking network request.
            Dynamic documents carry the request nonce. The CDN-cached static
            documents (proxy.ts) retain their inline-script CSP allowance. */}
        <script
          nonce={nonce}
          data-entry-cities={themeEntryCityIds}
          data-map-resume-max-age-ms={MAP_RESUME_MAX_AGE_MS}
          data-streets-light={openingGround?.light}
          data-streets-dark={openingGround?.dark}
          data-streets-wide-light={openingGround?.wide.light}
          data-streets-wide-dark={openingGround?.wide.dark}
          data-map-link-tag={MAP_LINK_TAG.source}
          dangerouslySetInnerHTML={{ __html: themeInitSource }}
        />
        {/* IDEAS B5 — Speculation Rules: declaratively prerender the LIKELY next
            page while the user browses the explore-London loop, so tapping
            through borough/Social surfaces is instant. Conservative by design:
              - eagerness "moderate" (hover/pointerdown intent) for prerender, so
                the browser only spends bandwidth/compute on links the user is
                actually about to click — avoids the over-prerendering + early
                analytics/side-effect risk flagged in B5.
              - candidates are href-prefix scoped to same-origin, GET-only,
                static-ish surfaces: /borough/* (borough chapters), /crawls,
                /social. EXPLICITLY excludes /map (heavy WebGL; a prerendered
                MapLibre canvas is wasteful and janky) and every route with side
                effects (auth, composer, /api).
            This is a JSON data block, NOT executable JavaScript: the browser
            parses it as speculation rules, never runs it. CSP: it is still
            governed by script-src, so under the per-request nonce policy
            (proxy.ts) it carries the nonce below; without it the browser would
            drop the rules. Unsupported browsers ignore an unknown script type
            entirely → pure progressive enhancement, zero behaviour change where
            it isn't understood. */}
        <script
          type="speculationrules"
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: serializeInlineScriptJson(SPECULATION_RULES),
          }}
        />
        {/* Site-wide JSON-LD (WebSite + Organization). Carries the nonce like
            every other inline script under the nonce CSP (proxy.ts). */}
        <JsonLd data={siteJsonLd} nonce={nonce} />
      </head>
      <body data-social-friends-launch={socialFriendsLaunchEnabled ? "1" : "0"}>
        {/* The nav, the phone tab bar and the command palette all name Social
            from this one server-known answer, so the served HTML carries the
            right label rather than correcting it after hydration. */}
        <SocialFriendsLaunchProvider value={socialFriendsLaunchEnabled}>
        <SplashAperture />
        <SkipLink />
        <ServiceNoticeBanner />
        {/* AuthProvider is additive: it establishes identity for signed-in users
            but never gates a route - anonymous browsing stays fully public. The
            session loads async client-side, so children render immediately. */}
        <AuthProvider>
          {/* Global ⌘K / Ctrl+K command palette (feature N1). A client provider
              mounted at the root so the shortcut works from any page; it owns the
              open/close state and renders the dialog only while open. Wraps
              children so SiteNav's ⌘K affordance can read its context. */}
          <CommandPaletteProvider>
            <PlanMapNavigationProvider>
              {children}
              {modal}
              {/* App-wide bottom tab bar — mounted on every route and visible only
                  on ≤640px (see mobileNav.css). display:none on desktop leaves the
                  existing navs untouched.
                  Suspense boundary: it reads useSearchParams; under any future
                  prerendered route that read would otherwise bail the whole
                  page out to CSR. Harmless today, required tomorrow. */}
              <Suspense fallback={<MobileTabBarClearanceFallback />}>
                <MobileTabBar />
              </Suspense>
              {/* Night Mode card, Pub Pal summon, first-run tour, A2HS prompt and
                  native push explainer all render nothing on first paint, so they
                  load lazily after hydration — see DeferredShellExtras. */}
              <DeferredShellExtras />
              {/* One Pal voice call across /pal and /map. Renders nothing
                  until an available /pal voice panel mounts. */}
              <PalVoiceHost />
              {/* Silent offline SW registration (issue #32) — renders nothing,
                  production-only, registers after load. */}
              <OfflineReady />
              <ClientErrorReporter />
              {/* Install funnel signals share the analytics preference. */}
              <A2HSTracking />
              {/* Keep Home reachable after a direct launch into another route. */}
              <EntryBootStamp />
              <ThemeAttribute />
            </PlanMapNavigationProvider>
          </CommandPaletteProvider>
        </AuthProvider>
        </SocialFriendsLaunchProvider>
        {/* Vercel Web Analytics (R3) and Speed Insights — consent-gated
            pageviews and vitals via beforeSend. Product events use the
            separately allow-listed rail in lib/analytics.ts. Outside
            AuthProvider on purpose: it's app infra, not identity. */}
        <ConsentAwareVercelAnalytics />
        <ConsentAwareVercelSpeedInsights />
        <Suspense fallback={null}>
          <PosthogPageviews />
          <PosterLandingAnalytics />
        </Suspense>
        <DeploymentSkewRecovery />
        <RestoredAccountReload />
        <FaceHoldRelease />
        {/* Wild switch preview (lib/wildMode.ts): Night falls. Renders nothing
            and loads nothing more while the switch is off. */}
        <NightFallGate />
      </body>
    </html>
  );
}
