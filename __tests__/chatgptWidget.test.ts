import { readFile } from "node:fs/promises";

import postcss, { type AtRule, type Declaration, type Rule } from "postcss";
import { expect, it } from "vitest";

import { nightArchitectWidget } from "@/lib/chatgpt/widget.server";
import { sharedWidgetStyles } from "@/scripts/chatgpt-map/shared-styles.mjs";

it("carries actual theme tokens and price classes without global UI rules", async () => {
  const [light, dark, materials] = await Promise.all([
    readFile("app/globals.css", "utf8"),
    readFile("app/theme.css", "utf8"),
    readFile("app/materials.css", "utf8"),
  ]);
  const css = sharedWidgetStyles(light, dark, materials);
  expect(css).toMatch(/\.priceBand-cheap\s*\{/);
  expect(css).toMatch(/--price-band-ink:\s*var\(--price-band-cheap-ink\)/);
  const tree = postcss.parse(css);
  const osDark = tree.nodes.find((node): node is AtRule =>
    node.type === "atrule" && node.params === "(prefers-color-scheme:dark)")!.nodes![0] as Rule;
  const hostDark = tree.nodes.find((node): node is Rule =>
    node.type === "rule" && node.selector === ':root[data-theme="dark"]')!;
  expect(osDark.selector).toBe(':root:not([data-theme="light"])');
  expect(hostDark.nodes.some((node) => (node as Declaration).prop === "--paper")).toBe(true);
  expect(hostDark.nodes.map(String)).toEqual(osDark.nodes.map(String));
  expect(css).not.toContain("@import");
  expect(css).not.toContain(".siteNav");
  expect(() => sharedWidgetStyles(":root{}body{}", 'html[data-theme="dark"]{}', ":root{}")).toThrow();
});

it("loads no remote script, stylesheet or import", async () => {
  expect(await nightArchitectWidget()).not.toMatch(/<script[^>]+src=|<link[^>]+href=|import\(|new Blob/);
});
