// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// readTokens forces a whole-page style recalc, and the map pins rebuild on
// every venue read. It reads the theme once per set of theme inputs.
async function freshReadTokens() {
  vi.resetModules();
  return (await import("@/components/map/canvas/tokens")).readTokens;
}

describe("readTokens holds one read per set of theme inputs", () => {
  let computed: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.setAttribute("style", "--ink: #101010");
    computed = vi.spyOn(window, "getComputedStyle");
  });

  afterEach(() => {
    computed.mockRestore();
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-theme");
    for (const sheet of document.querySelectorAll("style[data-test]")) sheet.remove();
  });

  it("reads again when the theme switches", async () => {
    const readTokens = await freshReadTokens();
    const light = readTokens();
    document.documentElement.dataset.theme = "dark";
    document.documentElement.setAttribute("style", "--ink: #f0f0f0");
    const dark = readTokens();
    expect(dark).not.toBe(light);
    expect(dark.ink).toBe("#f0f0f0");
    expect(readTokens()).toBe(dark);
  });
});
