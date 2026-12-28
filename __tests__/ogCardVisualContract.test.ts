import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

import { describe, expect, it, vi } from "vitest";

vi.mock("next/og", () => ({
  ImageResponse: class extends Response {
    constructor(element: ReactElement) {
      super(renderToStaticMarkup(element));
    }
  },
}));

import { GET } from "@/app/api/crawl-card/route";

describe("OG card visual contract", () => {
  it("does not print a price supplied in the share URL", async () => {
    const response = await GET(new Request("http://localhost/api/crawl-card?total=4.60"));
    expect(await response.text()).not.toContain("£4.60");
  });
});
