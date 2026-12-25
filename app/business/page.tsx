import type { Metadata } from "next";

import BusinessApp from "@/components/business/BusinessApp";
import { BUSINESS_PATH } from "@/lib/businessRoute";
import { infoPageMetadata } from "@/lib/infoPageMetadata";

const TITLE = "PubMaxx for Business";

export const metadata: Metadata = {
  ...infoPageMetadata(BUSINESS_PATH, TITLE,
    "Get more people into your pub. Reward your regulars and see how often people look you up, ask for directions and plan a night with you. First month of Pro free."),
  // The tab and the desktop app show this name alone.
  title: { absolute: TITLE },
};

export default function BusinessPage() {
  return <BusinessApp />;
}
