// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import DotFooter from "@/components/wild/DotFooter";

describe("the dot footer", () => {
  it("names the brand for a screen reader and repeats the landing's own counts", () => {
    const html = renderToStaticMarkup(
      createElement(DotFooter, {
        counts: [
          { figure: "938", words: "pubs in our London pub list with a listed price" },
          { figure: "46,301", words: "UK pub listings from OpenStreetMap" },
        ],
      }),
    );
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="PUBMAXX"');
    expect(html).toContain('<span class="wildDotsCount">938</span> pubs in our London pub list with a listed price.');
    expect(html).toContain('<span class="wildDotsCount">46,301</span> UK pub listings from OpenStreetMap.');
  });

  it("prints no counts line when the landing has no counts", () => {
    const html = renderToStaticMarkup(createElement(DotFooter, { counts: [] }));
    expect(html).not.toContain("wildDotsCounts");
  });
});
