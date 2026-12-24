import type { Metadata } from "next";

import BusinessApp from "@/components/business/BusinessApp";

export const metadata: Metadata = {
  title: { absolute: "PubMaxx for Business" },
  description: "Table requests and weekly figures for the people who run a pub.",
  robots: { index: false, follow: false },
};

export default function BusinessPage() {
  return <BusinessApp />;
}
