import type { Metadata } from "next";
import { appPageTitle, metadataSiteName } from "@/lib/brandNaming";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

const IMAGE = "/og.png?v=20260715-coral";

// Next adds the document suffix. The two share previews need their own title.
export function infoPageMetadata(
  path: `/${string}`,
  title: string,
  description: string,
  openGraphImages: NonNullable<Metadata["openGraph"]>["images"] | null = [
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
      images: openGraphImages ?? undefined,
    },
    twitter: { ...preview, card: "summary_large_image", images: [IMAGE] },
  };
}
