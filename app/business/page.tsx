import type { Metadata } from "next";

import BusinessApp from "@/components/business/BusinessApp";
import { BUSINESS_PATH } from "@/lib/businessRoute";
import { infoPageMetadata } from "@/lib/infoPageMetadata";

const TITLE = "PubMaxx for Business";

export const metadata: Metadata = {
  ...infoPageMetadata(BUSINESS_PATH, TITLE,
    "Get more people into your pub. Answer table requests from groups, reward your regulars and see how many came. First month of Pro free."),
  // The tab and the desktop app show this name alone.
  title: { absolute: TITLE },
};

export default function BusinessPage() {
  return <BusinessApp />;
}
