// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GET } from "@/app/app-entry/route";
import { readThemeInitSource } from "@/lib/themeInit.server";

describe("the static app-entry document", () => {
  it("carries the entry script inline, with no request before the decision", async () => {
    const response = GET();
    const html = await response.text();
    const document = new DOMParser().parseFromString(html, "text/html");
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const scripts = [...document.querySelectorAll("script")];
    expect(scripts.map((script) => script.getAttribute("src"))).toEqual([null]);
    expect(scripts[0]?.textContent).toBe(readThemeInitSource());
    expect(new TextEncoder().encode(html).length - new TextEncoder().encode(readThemeInitSource()).length)
      .toBeLessThan(1024);
    expect(document.querySelectorAll("link, img, style")).toHaveLength(0);
    expect(html).not.toContain("_next/");
  });

  it("hands the launch to the root when the entry script never runs", async () => {
    const document = new DOMParser().parseFromString(await GET().text(), "text/html");
    const refresh = document.querySelector('meta[http-equiv="refresh"]');
    const script = document.querySelector("script");
    expect(refresh?.getAttribute("content")).toBe("2;url=/");
    // Declared first, so the script's own location.replace supersedes it.
    expect(refresh!.compareDocumentPosition(script!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
