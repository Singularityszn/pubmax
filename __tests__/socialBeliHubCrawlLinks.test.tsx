// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SocialBeliHub from "@/components/social/SocialBeliHub";
import { curatedCrawls, curatedCrawlMapHref } from "@/lib/curatedCrawls";

const featuredCrawlIds = [
  "victorian-soho",
  "fleet-street-writers",
  "bloomsbury-literary",
  "riverside-heritage",
];

describe("Social curated crawl links", () => {
  it("uses the crawls directory map destination for every featured crawl", () => {
    const crawls = featuredCrawlIds.map((id) => curatedCrawls.find((crawl) => crawl.id === id)!);
    expect(crawls.every(Boolean)).toBe(true);

    const html = renderToStaticMarkup(createElement(SocialBeliHub, { crawls, pints: [] }));
    const document = new DOMParser().parseFromString(html, "text/html");

    for (const crawl of crawls) {
      const link = [...document.querySelectorAll<HTMLAnchorElement>(".socialCrawlCard__body")]
        .find((candidate) => candidate.textContent?.includes(crawl.name));
      expect(link?.getAttribute("href"), crawl.id).toBe(curatedCrawlMapHref(crawl));
    }
  });
});
