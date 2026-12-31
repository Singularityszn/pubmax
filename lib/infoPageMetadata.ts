import type { Metadata } from "next";
import { appPageTitle, metadataSiteName } from "@/lib/brandNaming";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

const IMAGE = "/og.png?v=20261230-uk-ireland";

// Next adds the document suffix. The two share previews need their own title.
export function infoPageMetadata(
  path: `/${string}`,
  title: string,
  description: string,
  openGraphImages: NonNullable<Metadata["openGraph"]>["images"] = [
    { url: IMAGE, width: 1200, height: 630, alt: "PUBMAXX nightlife map and planner" },
  ],
): Metadata {
  const preview = { title: appPageTitle(title), description };
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      ...preview,
      url: `${PRODUCTION_SITE_ORIGIN}${path}`,
      siteName: metadataSiteName(),
      type: "website",
      images: openGraphImages,
    },
    twitter: { ...preview, card: "summary_large_image", images: [IMAGE] },
  };
}

// Only the default listing and the listed pubs have a sequence of distinct
// pages. Other filter and sort variants consolidate at the start of a listing.
export function indexPageMetadata(
  path: "/historic" | "/historic?listed=1" | "/pubs",
  page: number,
  title: string,
  description: string,
): Metadata {
  return infoPageMetadata(
    page > 1 ? `${path}${path.includes("?") ? "&" : "?"}page=${page}` : path,
    page > 1 ? `${title}, page ${page}` : title,
    description,
    ["/og.png"],
  );
}
