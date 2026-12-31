import type { MetadataRoute } from "next";

import { PUBLIC_CARDS, RESTRICTED_CRAWLERS } from "@/lib/crawlerAccess.mjs";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

// Ordinary search engines can index the public pages. Exclude these paths:
//   /data/       downloadable packs for the map, not search documents.
//   /api/        JSON/al endpoints, not documents (the share-card images in
//                ALLOW below are the exception).
//   /admin       moderation console.
//   /p/          Pint Drop permalinks — friends-gated UGC keyed by an opaque id
//                (app/p/[id] withholds hidden/friends drops); not a public page.
//   /plan/       private crawl-planning sessions (per-user working state).
//   /ledger and /bar-tab stay crawlable so their redirects can be followed.
//   /messages,   private user surfaces.
//   /profile,
//   /activity,
//   /auth
//   /map/arrival the per-request half of /map (lib/mapDocumentTwin.ts). Every
//                document it renders is canonically /map, so it is a render
//                target rather than an address; its pages say noindex too.
//
// Shared Round and invite links (/rounds/, /invite/) stay readable so that X and
// LinkedIn can draw their previews. Each page says noindex, which a crawler
// obeys only on a page it may read. The Round itself stays behind /api/.
//
// Preview / development deployments (anything other than VERCEL_ENV=production)
// are NOT the product. They get a total disallow plus X-Robots-Tag from
// proxy.ts so a share link or lifted deployment protection cannot create a
// second indexed copy of pubmaxxing.com. The check is the Vercel env var, not
// the hostname — preview hosts change every deployment.
//
// Next caches this metadata route by default. The deployment environment
// selects the production or non-production policy.

// Search indexers also stay off action addresses. Each one is noindex or
// canonical to another page, and every pub page links four of them, so they
// take crawls that real pages wait for. Only these named groups carry the
// rule: a link-preview crawler (X, LinkedIn) reads the wildcard group and must
// still fetch a shared /map?sel= link to draw its card.
const SEARCH_INDEXERS = ["Googlebot", "Bingbot"] as const;
const ACTION_ADDRESSES = ["/map?", "/map/*?", "/login?", "/plan?", "/moment?"];

// Private / member-tokened / ephemeral-UGC surfaces kept out of every crawler.
const DISALLOW = [
  "/api/",
  "/data/",
  "/admin",
  "/p/",
  "/plan/",
  "/messages",
  "/profile",
  "/activity",
  "/auth",
  "/map/arrival",
];

// Public share-card images that live under /api/ but are named as og:image /
// twitter:image by crawlable pages. A crawler that obeys robots.txt (Googlebot,
// Bingbot, Twitterbot, LinkedInBot) will not fetch an image the file disallows,
// so a blanket "/api/" left the homepage, crawl, list, pint and city links with
// no preview image in search results and on X. Each Allow is longer than
// "/api/", so under RFC 9309's longest-match rule it wins for its path only.
// /api/plan-card stays out: it draws /plan/, which is itself disallowed.
const ALLOW = ["/", ...PUBLIC_CARDS];

function isProductionDeployment(): boolean {
  return process.env.VERCEL_ENV === "production";
}

export default function robots(): MetadataRoute.Robots {
  // Non-production: block every path. No sitemap, no host, no AI allow list —
  // a preview must never look crawlable even if protection is off.
  if (!isProductionDeployment()) {
    return {
      rules: {
        userAgent: "*",
        disallow: "/",
      },
    };
  }

  return {
    rules: [
      { userAgent: "*", allow: ALLOW, disallow: DISALLOW },
      { userAgent: RESTRICTED_CRAWLERS, allow: "/terms$", disallow: "/" },
      ...SEARCH_INDEXERS.map((userAgent) => ({
        userAgent,
        allow: ALLOW,
        disallow: [...DISALLOW, ...ACTION_ADDRESSES],
      })),
    ],
    sitemap: `${PRODUCTION_SITE_ORIGIN}/sitemap.xml`,
    host: PRODUCTION_SITE_ORIGIN,
  };
}
