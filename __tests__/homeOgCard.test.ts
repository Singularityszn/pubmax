import { type ReactNode } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/homeCardFigures.server", () => ({ loadHomeCardFigures: vi.fn() }));
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(element: ReactNode, options?: { headers?: HeadersInit }) {
      return new Response(renderToStaticMarkup(element), { headers: options?.headers });
    }
  },
}));

import { metadata as homeMetadata } from "@/app/page";
import { GET as referralGet } from "@/app/r/[code]/route";
import { loadHomeCardFigures } from "@/lib/homeCardFigures.server";
import { renderHomeOgCard } from "@/lib/homeOgCard";
import { SITE_HEADLINE } from "@/lib/siteProductCopy";

// A referral link (/r/<code>) 307s to /#referral=…, whose head is the homepage's,
// so an invite preview IS this image. One derived source for the numbers, and the
// header's own wordmark.

describe("home card figures are derived, never typed in", () => {
  it.each([
    ["is incomplete", async () => null],
    ["fails", async () => { throw new Error("EIO: price read failed"); }],
  ])("draws no counts when the read %s, and the card is not held", async (_, read) => {
    vi.mocked(loadHomeCardFigures).mockImplementationOnce(read);
    const response = await renderHomeOgCard();
    const markup = await response.text();
    expect(markup).not.toMatch(/pint price|UK drink prices|cities/);
    expect(markup).toContain(SITE_HEADLINE);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("the invite path needs no card of its own", () => {
  it.each(["friday-pints", "code with & = # ?"])(
    "lands referral %s on the homepage, whose head names this card",
    async (code) => {
      const response = await referralGet(new Request("https://pubmaxxing.com/r/invite"), {
        params: Promise.resolve({ code }),
      });
      expect(response.status).toBe(307);
      const destination = new URL(response.headers.get("location")!);
      expect(destination.origin).toBe("https://pubmaxxing.com");
      expect(destination.pathname).toBe("/");
      expect(destination.search).toBe("");
      expect(new URLSearchParams(destination.hash.slice(1)).get("referral")).toBe(code);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(homeMetadata.openGraph?.images).toEqual([
        expect.objectContaining({ url: "/api/home-card?v=uk-ie-20261230", width: 1200, height: 630 }),
      ]);
      expect(homeMetadata.twitter?.images).toEqual(["/api/home-card?v=uk-ie-20261230"]);
    },
  );
});
