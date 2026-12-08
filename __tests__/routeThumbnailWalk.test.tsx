import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import RouteThumbnail from "@/app/crawls/RouteThumbnail";

it("marks the normalized route and each stop for the Walk", () => {
  const html = renderToStaticMarkup(createElement(RouteThumbnail, {
    points: [[-0.1, 51.5], [-0.12, 51.51]], stopNumbers: [1, 2], walk: true,
  }));
  expect(html).toContain('pathLength="1"');
  expect(html).toContain('data-walk="line"');
  expect(html.match(/data-walk="stop"/g)).toHaveLength(2);
});
