// `/map` is prerendered, so it has exactly ONE document. This is the fence
// around which requests that document may answer.
//
// Two ways to get it wrong, and both are silent. Send too little to the twin
// and a share link is served the plain London card, or a town arrival lands on
// the London map with nothing anywhere saying why. Send too much and every
// selection deep link (`?sel=`) falls off the CDN and back into the cold-start
// lottery the split exists to end.

import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { generateMetadata } from "@/app/map/arrival/page";
import {
  MAP_DOCUMENT_PATH,
  MAP_DOCUMENT_TWIN_PATH,
  mapRequestNeedsDocumentTwin,
} from "@/lib/mapDocumentTwin";
import { securityProxy } from "@/proxy";

function rewriteTargetFor(url: string): string | null {
  const response = securityProxy(
    new NextRequest(url, { headers: { host: "pubmaxxing.com" } }),
  );
  const rewritten = response.headers.get("x-middleware-rewrite");
  if (!rewritten) return null;
  return new URL(rewritten, "https://pubmaxxing.com").pathname;
}

describe("which /map requests need their own document", () => {
  it.each([
    ["a town arrival", "?place=Oxford&lat=51.752&lng=-1.2577"],
    ["national browse", "?uk=1"],
    ["a cult story band", "?band=subcrawl"],
    ["a curated crawl share", "?crawl=soho-classics"],
    ["a stop list", "?pubs=venue-a,venue-b,venue-c"],
    ["a pint share", "?sel=venue-xjf3n0&card=pint"],
  ])("%s does", (_label, query) => {
    expect(mapRequestNeedsDocumentTwin(query)).toBe(true);
  });
});

describe("the proxy rewrite", () => {
  it("rewrites a prefetch of a share link too", () => {
    // A prefetch skips the CSP block entirely. Left unrewritten, the client
    // router would cache the plain shell's payload under the share link's URL.
    expect(
      rewriteTargetFor("https://pubmaxxing.com/map?crawl=soho-classics"),
    ).toBe(MAP_DOCUMENT_TWIN_PATH);
    const response = securityProxy(
      new NextRequest("https://pubmaxxing.com/map?crawl=soho-classics", {
        headers: { host: "pubmaxxing.com", "next-router-prefetch": "1" },
      }),
    );
    expect(response.headers.get("x-middleware-rewrite")).toBeTruthy();
  });
});

describe("the arrival document metadata", () => {
  it.each([
    ["national browse", { uk: "1" }, "Pubs across the UK and Ireland"],
    ["a Dublin walk", { mode: "build", pubs: "venue-ie-w294962764,venue-ie-n10013398691" }, "Your pub walk"],
    ["a shared walk from national browse", { uk: "1", mode: "build", pubs: "venue-ie-w294962764,venue-ie-n10013398691" }, "Your pub walk"],
    ["place arrival", { place: "Sheffield", lat: "53.3800941", lng: "-1.4789213" }, "Sheffield pub map"],
    ["pint share", { sel: "venue-xjf3n0", card: "pint" }, "A pint on the PUBMAXX map"],
    ["curated crawl", { crawl: "victorian-soho", pubs: "venue-a,venue-b" }, "Victorian Soho · London"],
  ])("answers %s with the /map canonical", async (label, searchParams, expectedTitle) => {
    const metadata = await generateMetadata({ searchParams: Promise.resolve(searchParams) });

    expect(metadata.alternates?.canonical).toBe(MAP_DOCUMENT_PATH);
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.title).toBe(expectedTitle);
  });
});
