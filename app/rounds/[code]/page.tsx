import type { Metadata } from "next";

import RoundPageClient from "./RoundPageClient";

// What a chat shows for the link. Anyone in that chat can read it, so it never reads the Round.
const ROUND_PREVIEW = {
  title: "You’re invited to a Round",
  description: "Open the link to join.",
};
const ROUND_PICTURE = "/rounds/opengraph-image";

// Server shell for /rounds/[code] so the route carries real metadata (the
// client component can't export it). A round code is an ephemeral, shared
// session token, not a durable public page (matching /rounds itself), so it is
// noindex, follow:false.
export const metadata: Metadata = {
  title: "Round",
  description: "Join the Round and see where your friends are heading next on PUBMAXX.",
  robots: { index: false, follow: false },
  openGraph: { ...ROUND_PREVIEW, type: "website", siteName: "PUBMAXX", images: [{ url: ROUND_PICTURE, width: 1200, height: 630, alt: ROUND_PREVIEW.title }] },
  twitter: { ...ROUND_PREVIEW, card: "summary_large_image", images: [ROUND_PICTURE] },
};

export default function RoundPage({
  params,
}: {
  params: Promise<{ code: string }>;
}): React.JSX.Element {
  return <RoundPageClient params={params} />;
}
