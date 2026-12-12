import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Two rules every screen keeps, stated once:
 *
 * 1. No visible control is covered by something else.
 * 2. A page never says it has no prices while it shows one.
 *
 * Both read the painted page, so a screen needs no list of its own controls.
 */

const CONTROLS = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[role=button]",
  "[role=link]",
  "[role=tab]",
  "[role=switch]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=option]",
  "[role=combobox]",
].join(",");

type ScreenRuleOptions = {
  /**
   * The one overlay this screen opened on purpose, as a selector. Controls
   * behind it may be covered by it. Its own controls may not be covered.
   */
  openOverlay?: string;
  /** The controls must answer where they stand, with no scroll to clear them. */
  atRest?: boolean;
};

/**
 * Describe each control that another element covers, as "control <- cover".
 *
 * A control is read where it rests, and again in the middle of its scroller
 * when it is covered or off screen: content may pass under a fixed bar as long
 * as a person can scroll it clear. `atRest` drops that second read. The centre and the middle of each side must
 * answer, so a bar over the lower edge of a button counts.
 */
export async function coveredControls(
  controls: Locator,
  { openOverlay, atRest = false }: ScreenRuleOptions = {},
): Promise<string[]> {
  return controls.evaluateAll((elements, { overlaySelector, atRest }) => {
    const name = (element: Element) => {
      const label =
        element.getAttribute("aria-label") ||
        element.textContent?.replace(/\s+/g, " ").trim().slice(0, 40) ||
        "";
      const classes = Array.from(element.classList).slice(0, 2).map((value) => `.${value}`).join("");
      return `${element.tagName.toLowerCase()}${classes}${label ? ` "${label}"` : ""}`;
    };

    /** The painted boxes, cut to the viewport and to every clipping ancestor. */
    const paintedBoxes = (element: Element) => {
      let left = 0;
      let top = 0;
      let right = window.innerWidth;
      let bottom = window.innerHeight;
      let position = getComputedStyle(element).position;
      for (
        let node = element.parentElement;
        node && node !== document.body && position !== "fixed";
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        if (style.overflowX !== "visible" || style.overflowY !== "visible") {
          const clip = node.getBoundingClientRect();
          left = Math.max(left, clip.left);
          top = Math.max(top, clip.top);
          right = Math.min(right, clip.right);
          bottom = Math.min(bottom, clip.bottom);
        }
        position = style.position;
      }
      return Array.from(element.getClientRects(), (box) => ({
        left: Math.max(left, box.left),
        top: Math.max(top, box.top),
        right: Math.min(right, box.right),
        bottom: Math.min(bottom, box.bottom),
      })).filter((box) => box.right - box.left >= 8 && box.bottom - box.top >= 8);
    };

    /** null: nothing painted here. []: clear. Otherwise what covers it. */
    const covers = (element: Element): Element[] | null => {
      const boxes = paintedBoxes(element);
      if (boxes.length === 0) return null;
      return boxes.flatMap((box) => {
        const x = (box.left + box.right) / 2;
        const y = (box.top + box.bottom) / 2;
        return [
          [x, y],
          [x, box.top + 3],
          [x, box.bottom - 3],
          [box.left + 3, y],
          [box.right - 3, y],
        ].flatMap(([pointX, pointY], index) => {
          const hit = document.elementFromPoint(pointX, pointY);
          if (!hit || element.contains(hit)) return [];
          // A rounded side can show the parent. The centre cannot.
          if (index > 0 && hit.contains(element)) return [];
          if (hit.closest("label")?.control === element) return [];
          return [hit];
        });
      });
    };

    const overlay = overlaySelector ? document.querySelector(overlaySelector) : null;
    const start = { x: window.scrollX, y: window.scrollY };
    const found: string[] = [];
    for (const element of elements) {
      const live = element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        !element.closest("[inert]") && getComputedStyle(element).pointerEvents !== "none";
      if (!live && !atRest) continue;
      let hits = live ? covers(element) : null;
      if (atRest && hits === null) found.push(`${name(element)} <- nothing painted to press`);
      if (!atRest && (hits === null || hits.length > 0)) {
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        hits = covers(element);
      }
      const behindOverlay = overlay !== null && !overlay.contains(element);
      const cover = hits?.find((hit) => !(behindOverlay && overlay.contains(hit)));
      if (cover) found.push(`${name(element)} <- ${name(cover)}`);
    }
    window.scrollTo({ left: start.x, top: start.y, behavior: "instant" });
    return found;
  }, { overlaySelector: openOverlay ?? null, atRest });
}

/**
 * Describe each "no prices" line that shares its subject with a shown price.
 *
 * The subject of a line in a list row is that row. The subject of any other
 * line is the sheet, or the page, that it stands in.
 */
export async function priceContradictions(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // "We don't list prices where you are yet" stays out: it is about the
    // visitor's location and can correctly sit beside London prices.
    const ABSENCE = /\bno (?:[a-z-]+ ){0,4}?prices?\b/i;
    const PRICE = /£\s?\d/;
    const lines: { element: Element; text: string }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const element = walker.currentNode.parentElement;
      const text = walker.currentNode.textContent?.replace(/\s+/g, " ").trim();
      if (!element || !text || element.closest("script, style, noscript, option")) continue;
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const box = element.getBoundingClientRect();
      if (box.width > 1 && box.height > 1) lines.push({ element, text });
    }
    const subjectOf = (element: Element) =>
      element.closest("button, a[href], [role=button], [role=link], [role=tab], li, article, tr, [role=listitem], [role=option], [role=row]") ??
      element.closest("[role=dialog], main") ??
      document.body;
    return lines.filter(({ text }) => ABSENCE.test(text)).flatMap(({ element, text }) => {
      const subject = subjectOf(element);
      const price = lines.find((line) => PRICE.test(line.text) && subject.contains(line.element));
      return price ? [`"${text}" beside "${price.text}"`] : [];
    });
  });
}

/** Hold one settled screen to both rules. */
export async function expectScreenRules(page: Page, options: ScreenRuleOptions = {}): Promise<void> {
  await expect(async () => {
    expect(await coveredControls(page.locator(CONTROLS), options), "controls covered by something else").toEqual([]);
    expect(await priceContradictions(page), '"no prices" beside a shown price').toEqual([]);
  }).toPass({ timeout: 10_000 });
}
