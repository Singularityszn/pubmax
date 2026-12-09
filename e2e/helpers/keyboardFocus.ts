import type { Page } from "@playwright/test";

export type FocusReport = {
  tag: string;
  className: string;
  name: string;
  width: number;
  height: number;
  /** True when the element, or a wrapper owning its ring, paints one. */
  hasFocusIndicator: boolean;
};

export async function readFocus(page: Page): Promise<FocusReport | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const paintsRing = (node: HTMLElement): boolean => {
      const style = getComputedStyle(node);
      return (
        (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) ||
        (style.boxShadow !== "none" && style.boxShadow.trim().length > 0)
      );
    };
    // A bare input inside a painted field is the house pattern, and there the
    // WRAPPER owns the ring on :focus-within, so look a few levels up.
    let ring = false;
    let node: HTMLElement | null = el;
    for (let depth = 0; depth < 4 && node; depth += 1) {
      if (paintsRing(node)) {
        ring = true;
        break;
      }
      node = node.parentElement;
    }
    const box = el.getBoundingClientRect();
    return {
      tag: el.tagName,
      className: typeof el.className === "string" ? el.className : "",
      name:
        el.getAttribute("aria-label") ??
        (el.textContent ?? "").trim().slice(0, 60),
      width: Math.round(box.width),
      height: Math.round(box.height),
      hasFocusIndicator: ring,
    };
  });
}
