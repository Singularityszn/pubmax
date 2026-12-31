import type { Metadata } from "next";
import { gatedSocialPage } from "@/components/social/gatedSocialPage";

import ActivityClient from "./ActivityClient";

// Server shell for /activity so the route carries real metadata (the client
// component can't export it). This is a private, per-viewer notifications
// feed keyed to the signed-in handle, so it is noindex, follow:false — there
// is nothing here for a crawler to see.
export const metadata: Metadata = {
  title: "Activity",
  description: "New followers, reactions, comments and saved crawls.",
  robots: { index: false, follow: false },
};

export default function ActivityPage(): Promise<React.JSX.Element> {
  return gatedSocialPage("/activity", <ActivityClient />);
}
