import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";

import { describe, expect, it, vi } from "vitest";

vi.mock("next/og", () => ({
  ImageResponse: class ImageResponse {
    element: unknown;

    constructor(element: unknown) {
      this.element = element;
    }
  },
}));

import { GET } from "@/app/api/crawl-card/route";

describe("OG card visual contract", () => {
  it("does not print a price supplied in the share URL", async () => {
    const response = (await GET(new Request("http://localhost/api/crawl-card?total=4.60"))) as unknown as { element: ReactNode };
    expect(renderToStaticMarkup(response.element)).not.toContain("£4.60");
  });
});
