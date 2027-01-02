import type { Metadata } from "next";

import LandingPage from "@/components/landing/LandingPage";
import AppEntryRoute from "@/components/native/AppEntryRoute";
import { readUkPriceTotals } from "@/lib/ukPriceTotals.server";
import { landingNight } from "@/lib/landingNight.server";
import { landingBudgets } from "@/lib/landingBudgetPubs";
import { loadLandingPourLanes } from "@/lib/landingPourSnapshot.server";
import { loadLondonPintPool } from "@/lib/londonPintPool.server";
import { CENTRAL_PATCH } from "@/lib/nightPatches";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV } from "@/lib/socialLaunch";
import { HOME_PRODUCT_DESCRIPTION, SITE_HEADLINE } from "@/lib/siteProductCopy";
import { appPageTitle, BRAND_NAME } from "@/lib/brandNaming";
import JsonLd from "@/components/seo/JsonLd";
import { homeJsonLd } from "@/lib/siteJsonLd";

// The words a forwarded link shows beside the card. They say the same thing the
// page itself says, because a referral link (/r/<code>) lands on /#referral=…
// and so previews this head. The description also appears on the share card.
const HOME_CARD_URL = "/api/home-card?v=uk-ie-20261230";

// Match the coarse-pointer redirect in public/theme-init.js before downloading the home headline.
const HEADING_FACE = new URL("./_fonts/BricolageGrotesque-latin-wght-200-800.woff2", import.meta.url).toString();
const HEADING_FACE_SCREENS =
  "(min-width: 768px) and (min-height: 500px) and ((pointer: fine) or (pointer: none) or (min-height: 768px))";

// The homepage owns its title, description, canonical URL and share card.
//
// The card is drawn by /api/home-card, not by a root opengraph-image.tsx file
// convention: at the root segment that convention puts the whole card kit
// (next/og, its wasm, sharp, the brand fonts and the price dataset it counts)
// inside the deployed function of EVERY page, which is about 11 MB of
// cold-start weight per route. app/api/home-card/route.tsx carries the
// measurement. Next replaces a parent's openGraph object wholesale rather than
// merging it, so the homepage restates the fields it keeps.
export const metadata: Metadata = {
  // A layout's title template does not apply to its own root page segment.
  title: { absolute: `${BRAND_NAME} | ${SITE_HEADLINE}` },
  description: HOME_PRODUCT_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    title: appPageTitle(SITE_HEADLINE),
    description: HOME_PRODUCT_DESCRIPTION,
    url: "https://pubmaxxing.com",
    siteName: BRAND_NAME,
    type: "website",
    images: [
      {
        url: HOME_CARD_URL,
        width: 1200,
        height: 630,
        // No count here: this string is static metadata, so a figure typed in
        // would rot while the card's own figures are derived per render.
        alt: "PUBMAXX. Find the cheapest drink in the UK and Ireland",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: appPageTitle(SITE_HEADLINE),
    description: HOME_PRODUCT_DESCRIPTION,
    images: [HOME_CARD_URL],
  },
};

// THIS DOCUMENT IS PRERENDERED (captain decision 2026-08-09, recorded in
// proxy.ts): it drops the per-request CSP nonce so the Vercel CDN can hold it.
// Two rules follow, and both are enforced by tests:
//
//   1. Nothing per-request may be read here. `force-static` makes that a build
//      error rather than a silent per-request render, and it is also what stops
//      the root layout's nonce read (`headers()`) from pulling this route back
//      into dynamic rendering.
//   2. Nothing personal may reach this document. One prerendered copy is handed
//      to every stranger, so the viewer's handle, session and saved state are
//      fetched by the client after load, never rendered here.
//
// The physical QR path (PLG Wave 2) used to be answered here: printed codes use
// /?src=poster (+ optional utm_*) and the arrival goes to /near with the
// campaign query kept. Reading that query is per-request work, so proxy.ts now
// redirects it before this route is reached. lib/posterLanding.ts still owns
// where it lands.
export const dynamic = "force-static";
// Refresh the shared price document hourly.
export const revalidate = 3600;

export default async function Home() {
  const [pourLanes, { venues }] = await Promise.all([loadLandingPourLanes(), loadLondonPintPool()]);
  // Soft launch keeps friends-launch unset/off. Thread the same gate the Social
  // APIs use so Memory CTAs never promise "Open Social" while /social still
  // answers "not open yet."
  const socialFriendsLaunchEnabled = isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV]);

  return (
    <>
      <link rel="preload" as="font" type="font/woff2" href={HEADING_FACE} media={HEADING_FACE_SCREENS} crossOrigin="anonymous" />
      <JsonLd data={homeJsonLd} />
      {/* The fallback opens Explore on a shell launch and honours deep links. */}
      <AppEntryRoute />
      <LandingPage
        pourLanes={pourLanes}
        priceTotals={readUkPriceTotals()}
        budgets={landingBudgets(venues, CENTRAL_PATCH)}
        night={landingNight(venues)}
        socialFriendsLaunchEnabled={socialFriendsLaunchEnabled}
      />
    </>
  );
}
