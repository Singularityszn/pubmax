import type { Metadata } from "next";
import Link from "next/link";

import SiteNav from "@/components/nav/SiteNav";
import EmptyState from "@/components/ui/empty-state";

import "./story.css";

// Branded not-found for /crawls/[slug] — rendered when the page calls
// notFound() on an unknown OR draft slug (a draft is private, so it must look
// identical to missing). The shared EmptyState idiom: a short line, a grounded
// explainer, one quiet route back — never a bare 404.

export const metadata: Metadata = {
  title: "Crawl not found",
  robots: { index: false, follow: false },
};

export default function CrawlStoryNotFound(): React.JSX.Element {
  return (
    <main id="main" className="storyShell">
      <SiteNav />

      <EmptyState
        className="storyMissing"
        title="No crawl here"
        pageHeading
        action={<Link href="/crawls">Back to crawls</Link>}
      >
        This crawl doesn&rsquo;t exist, or it hasn&rsquo;t been published yet. Check the
        link with whoever sent it, or browse the crawls people have already put on
        record.
      </EmptyState>
    </main>
  );
}
