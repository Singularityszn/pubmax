import type { Metadata } from "next";
import EmailLinkPage from "@/components/auth/EmailLinkPage";
import SiteNav from "@/components/nav/SiteNav";

export const metadata: Metadata = {
  title: "Sign in", robots: { index: false, follow: false }, referrer: "no-referrer",
};

export default function EmailLinkRoute() { return <><SiteNav /><EmailLinkPage /></>; }
