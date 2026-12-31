"use client";

// Load the receipt as its own client chunk on every named route page.

import dynamic from "next/dynamic";

import type { WildCrawl } from "@/lib/wildPintLineCrawl";
import CrawlPresentationBoundary from "./CrawlPresentationBoundary";

const CrawlReceipt = dynamic(() => import("./CrawlReceipt"), {
  ssr: false,
  loading: () => <p>Loading the cost…</p>,
});

export default function CrawlReceiptGate({ crawl }: { crawl: WildCrawl }) {
  return <CrawlPresentationBoundary key={crawl.name} fallback={
    <p role="status">Couldn&apos;t load the cost. Each stop shows its price.</p>
  }><CrawlReceipt crawl={crawl} /></CrawlPresentationBoundary>;
}
