import type { Metadata } from "next";

import PubListImport from "@/components/plan/PubListImport";
import PlanComposerEntry from "@/components/plan/PlanComposerEntry";
import PlanPubReturn from "@/components/plan/PlanPubReturn";
import PlanPubComparison from "@/components/plan/PlanPubComparison";
import PlanShortlistEntry from "@/components/plan/PlanShortlistEntry";
import PlanStarterRoute from "@/components/plan/PlanStarterRoute";
import SiteNav from "@/components/nav/SiteNav";
import { appPageTitle, metadataSiteName } from "@/lib/brandNaming";
import { loadPlanAreaPricedCounts } from "@/lib/planAreaPricedCounts.server";
import { loadPlanAreaTimeFits } from "@/lib/planAreaHours.server";
import { nightAreasByCity } from "@/lib/nightAreas";
import { getCity } from "@/lib/cities";
import { PLAN_HEADING } from "@/lib/planCopy";

import { prerenderedPlanStarter } from "./planStarter.server";
import "./plan.css";
import "@/components/plan/planShortlist.css";
// The styles of the painted empty form, in the composer's own import order. They follow plan.css, as they do
// when the composer's code brings them.
import "@/components/plan/planAreaSelect.css";
import "@/components/ui/chip.css";
import "@/components/plan/planAreaStep.css";
import "@/components/plan/planPubPicker.css";
import "@/components/plan/planAddMorePubs.css";
import "@/components/plan/planCreateSheet.css";
import "@/components/plan/planWhen.css";
import "@/components/plan/planNightForm.css";

// THIS DOCUMENT IS PRERENDERED (product decision 17 Oct 2026, recorded in
// proxy.ts beside the other CDN-cached documents): it drops the per-request
// CSP nonce so the Vercel CDN can hold it. Nothing per-request may be read
// here and nothing personal may reach it, because one copy is handed to every
// stranger; the composer reads drafts, the session and any ask in the address
// in the browser, after load.
export const dynamic = "force-static";
// Starter cache behaviour: docs/rules/components-venue-plan-and-message-surfaces.md.
export const revalidate = 3600;

const PAGE_TITLE = PLAN_HEADING;
const PAGE_DESCRIPTION =
  "Put the pubs in order, pick a time, and send one link to the crew.";
/** The site card. There is no per-plan card until a plan exists. */
const SITE_CARD = "/og.png?v=20261230-uk-ireland";

// WHAT A CRAWLER AND AN UNFURLER GET FROM THE BLANK COMPOSER.
//
// Astra F09 (6 Sep 2026): this route carried no metadata of its own beyond a
// title, so it inherited the ROOT layout's Open Graph block whole. Every share
// of /plan unfurled as the homepage: og:url https://pubmaxxing.com, the
// site-wide title and the site-wide description, over a page that is the
// planner. The route retains the noindex decision below.
//
// THREE decisions, and each is its own question.
//
// 1. NOINDEX, FOLLOW. The shared starter does not expose a personal draft.
//    The reader's draft remains browser-owned. Following stays on because
//    /plan links to the map and the pubs, which are the indexable content.
//
// 2. IT STILL CARRIES A CANONICAL, which /out and /places deliberately do not.
//    Their reason was that ANOTHER indexable family already publishes the same
//    content, so a second canonical would compete for it. Nothing else owns
//    /plan. What a canonical does here is collapse the shareable handoff
//    variants (?query=, ?occasion=, ?describe=, ?from=) onto one address, and
//    a canonical is not an indexing instruction. /near carries the same pair
//    for the same reason.
//
// 3. THE OPEN GRAPH BLOCK IS THE ROUTE'S OWN, because an unfurler reads `og:`
//    and ignores robots, so a shared planner link has to say what the planner
//    is. The image stays the site card: there is no per-plan card until a plan
//    exists, and app/plan/[id] owns that one.
export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  robots: {
    index: false,
    follow: true,
    googleBot: { index: false, follow: true },
  },
  alternates: { canonical: "/plan" },
  openGraph: {
    title: appPageTitle(PAGE_TITLE),
    description: PAGE_DESCRIPTION,
    url: "/plan",
    siteName: metadataSiteName(),
    type: "website",
    // Next does not merge the root layout's images into a route that declares
    // its own `openGraph`, so the site card is named here or a shared planner
    // link unfurls with no picture at all.
    images: [SITE_CARD],
  },
  twitter: {
    card: "summary_large_image",
    title: appPageTitle(PAGE_TITLE),
    description: PAGE_DESCRIPTION,
    images: [SITE_CARD],
  },
};

export default async function NewPlanPage() {
  const [starter, areaTimeFits, areaPricedCounts] = await Promise.all([prerenderedPlanStarter(), loadPlanAreaTimeFits(), loadPlanAreaPricedCounts()]);
  return (
    <main id="main" className="planPage planPage--composer">
      {/* Standard site navigation: /plan is a shared-link surface and must
          never be a dead end. The route's head (kicker, h1, the one primary
          action) is the create sheet inside PlanComposer, so nothing
          is printed twice here. */}
      <SiteNav />
      <PlanShortlistEntry areas={nightAreasByCity().map(({ cityId, areas }) => ({
        city: getCity(cityId).displayName, options: areas.map(({ slug, name }) => ({ slug, name })),
      }))}>
        <PlanPubReturn>
          <PlanComposerEntry
            starter={starter ? { ask: starter.ask, route: <PlanStarterRoute starter={starter} /> } : null}
            areaTimeFits={areaTimeFits}
            areaPricedCounts={areaPricedCounts}
            more={<><PubListImport /><PlanPubComparison /></>}
          />
        </PlanPubReturn>
      </PlanShortlistEntry>
    </main>
  );
}
