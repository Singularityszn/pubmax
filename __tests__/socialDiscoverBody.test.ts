// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DiscoverBody } from "@/app/discover/DiscoverPageClient";

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

describe("embedded Social discovery", () => {
  it.each([true, false])("shows only the selected public author's server badge (embedded: %s)", async (embedded) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("IntersectionObserver", undefined);
    vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
      queueMicrotask(() => callback({ didTimeout: false, timeRemaining: () => 10 }));
      return 1;
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const createdAt = new Date().toISOString();
    const fetcher = vi.fn(async (url: string) => {
      if (url.startsWith("/data/discover/board.json")) {
        return Response.json({ cheapest: [], baselines: [] });
      }
      if (url !== "/api/pint-drops") return new Response(null, { status: 503 });
      return Response.json({ drops: [
        { venueId: "verified", handle: "accurate", priceGbp: 4, createdAt, verifiedContributor: true },
        { venueId: "other-wins", handle: "accurate", priceGbp: 6, createdAt, verifiedContributor: true },
        { venueId: "other-wins", handle: "other", priceGbp: 5, createdAt },
        { venueId: "anonymous", priceGbp: 5, createdAt, verifiedContributor: true },
        { venueId: "withheld", handle: "a PUBMAXXER", priceGbp: 5, createdAt, verifiedContributor: true },
        { venueId: "not-boolean", handle: "unverified", priceGbp: 5, createdAt, verifiedContributor: "true" },
      ] });
    });
    vi.stubGlobal("fetch", fetcher);
    try {
      await act(async () => root.render(createElement(DiscoverBody, { rivalry: [], heritageCrawls: [], embedded })));
      const rows = [...host.querySelectorAll(".tonightRow")];
      expect(rows).toHaveLength(5);
      expect(rows[0]?.textContent).toContain("@accurate");
      expect(rows[0]?.textContent).toContain("£4.00");
      expect(rows[0]?.textContent).toContain("Verified Contributor");
      for (const row of rows.slice(1)) expect(row.textContent).not.toContain("Verified Contributor");
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("reuses the public discovery body without nested page landmarks or chrome", () => {
    const html = renderToStaticMarkup(
      createElement(DiscoverBody, {
        rivalry: [],
        heritageCrawls: [],
        embedded: true,
      }),
    );

    expect(html).toContain("Choose your drink");
    expect(html).toContain("<h2");
    expect(html).not.toContain("<main");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain('aria-label="Site navigation"');
  });
});
