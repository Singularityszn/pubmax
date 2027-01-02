import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Four rules every screen keeps, stated once:
 *
 * 1. No visible control is covered by something else.
 * 2. A page never says it has no prices while it shows one.
 * 3. The page does not scroll sideways.
 * 4. No box cuts its text, unless the box asks for an ellipsis or a line limit.
 *
 * All read the painted page, so a screen needs no list of its own controls.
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
 * A control is read where it rests. Only controls with nothing painted are
 * scrolled into view, unless `atRest` is set. The centre and the middle of
 * each visible side must answer, so a bar over a button edge counts.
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
      // A hit test rounds to whole pixels, so under two pixels at a scroll edge answer for the neighbour.
      return Array.from(element.getClientRects(), (box) => ({
        left: Math.max(left, box.left),
        top: Math.max(top, box.top),
        right: Math.min(right, box.right),
        bottom: Math.min(bottom, box.bottom),
        least: Math.min(2, box.height),
        cut: box.top < top || box.bottom > bottom,
      })).filter((box) => box.right > box.left && box.bottom > box.top && box.bottom - box.top >= box.least);
    };

    /** null: nothing painted here. []: clear. Otherwise what covers it. */
    const covers = (element: Element): Element[] | null => {
      const boxes = paintedBoxes(element);
      if (boxes.length === 0) return null;
      const rect = element.getBoundingClientRect();
      const centreX = rect.left + rect.width / 2;
      const centreY = rect.top + rect.height / 2;
      const clippedByScroller = Array.from((function* () {
        for (let node = element.parentElement; node; node = node.parentElement) yield node;
      })()).some((node) => {
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        return ((/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) ||
          (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth)) &&
          (centreX < box.left || centreX >= box.right || centreY < box.top || centreY >= box.bottom);
      });
      const centreHit = centreX >= 0 && centreX < innerWidth && centreY >= 0 && centreY < innerHeight && !clippedByScroller
        ? document.elementFromPoint(centreX, centreY) : null;
      // A link that wraps onto two lines has its box centre on its own
      // paragraph, so only a single-line control is judged at that point.
      const wrapped = element.getClientRects().length > 1 && centreHit?.contains(element);
      const centreCovers = centreHit && !wrapped && !element.contains(centreHit) &&
        centreHit.closest("label")?.control !== element ? [centreHit] : [];
      return centreCovers.concat(boxes.flatMap((box) => {
        const x = (box.left + box.right) / 2;
        const y = (box.top + box.bottom) / 2;
        const insetX = Math.min(3, (box.right - box.left) / 2);
        const insetY = Math.min(3, (box.bottom - box.top) / 2);
        return [
          [x, y],
          [x, box.top + insetY],
          [x, box.bottom - insetY],
          [box.left + insetX, y],
          [box.right - insetX, y],
        ].flatMap(([pointX, pointY], index) => {
          const hit = document.elementFromPoint(pointX, pointY);
          if (!hit || element.contains(hit)) return [];
          // A rounded side can show the parent. The centre cannot.
          if (index > 0 && hit.contains(element)) return [];
          // Cut by a scroll edge, the sides are judged at a round corner, where the picture behind shows.
          if (index > 2 && box.cut) return [];
          if (hit.closest("label")?.control === element) return [];
          return [hit];
        });
      }));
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
      const rect = element.getBoundingClientRect();
      if (atRest && hits !== null && (rect.left + rect.width / 2 < 0 || rect.left + rect.width / 2 >= innerWidth ||
          rect.top + rect.height / 2 < 0 || rect.top + rect.height / 2 >= innerHeight)) {
        found.push(`${name(element)} <- centre outside viewport`);
      }
      const outsideViewport = rect.right <= 0 || rect.left >= innerWidth || rect.bottom <= 0 || rect.top >= innerHeight;
      if (!atRest && hits === null && outsideViewport) {
        const scrolls: { node: Element; left: number; top: number }[] = [];
        for (let node = element.parentElement; node; node = node.parentElement) {
          scrolls.push({ node, left: node.scrollLeft, top: node.scrollTop });
        }
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        hits = covers(element);
        for (const { node, left, top } of scrolls) node.scrollTo({ left, top, behavior: "instant" });
        window.scrollTo({ left: start.x, top: start.y, behavior: "instant" });
      }
      // Page content scrolls under the fixed tab bar and the Pal chat's sticky
      // composer, so a control they cover is judged again in the middle of
      // the screen, but only if a swipe on it reaches the page: a scroll box
      // that contains its overscroll keeps the page still.
      // A sticky strip that has not stuck yet scrolls with the page, and one
      // that has stuck reads as covered again after the scroll.
      if (!atRest && hits?.length && hits.every((hit) => {
        const bar = hit.closest(".mobileTabBar, .palChatComposer");
        return bar !== null && ["fixed", "sticky"].includes(getComputedStyle(bar).position);
      }) &&
          !document.querySelector(".mapStage") && document.scrollingElement &&
          document.scrollingElement.scrollHeight > innerHeight &&
          !Array.from((function* () { for (let node: Element | null = element; node; node = node.parentElement) yield node; })())
            .some((node) => {
              const style = getComputedStyle(node);
              return ["absolute", "fixed"].includes(style.position) ||
                (/(auto|scroll)/.test(style.overflowY) && style.overscrollBehaviorY !== "auto");
            })) {
        window.scrollBy({ top: rect.top + rect.height / 2 - innerHeight / 2, behavior: "instant" });
        const moved = element.getBoundingClientRect();
        const x = moved.left + moved.width / 2;
        const y = moved.top + moved.height / 2;
        const afterScroll = covers(element);
        if (x >= 0 && x < innerWidth && y >= 0 && y < innerHeight && afterScroll?.length === 0) hits = [];
        window.scrollTo({ left: start.x, top: start.y, behavior: "instant" });
      }
      // The Create bar stays at the foot of its own sheet while the fields scroll
      // under it, so a field it covers is judged again in the middle of that
      // sheet. A field that cannot scroll clear of the bar still counts.
      const bar = atRest || !hits?.length ? null : hits[0].closest(".planCreateSheet__save");
      const sheet = bar?.closest(".planCreateOverlay");
      if (bar && sheet?.contains(element) && getComputedStyle(bar).position === "sticky" && hits?.every((hit) => bar.contains(hit))) {
        const { top, bottom } = sheet.getBoundingClientRect();
        const { scrollTop } = sheet;
        sheet.scrollBy({ top: rect.top + rect.height / 2 - (top + bottom) / 2, behavior: "instant" });
        if (covers(element)?.length === 0) hits = [];
        sheet.scrollTo({ top: scrollTop, behavior: "instant" });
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
async function priceContradictions(page: Page): Promise<string[]> {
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

/**
 * Describe each way the content does not fit: a page that scrolls sideways,
 * or a line of text that a box shows in part and hides in part.
 *
 * A box that scrolls hides nothing, because a person can reach the rest. A box
 * that asks for an ellipsis or a line limit cuts on purpose. A line that stands
 * wholly outside a box is a slide or a closed drawer, not cut text.
 */
async function unfitContent(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found = new Set<string>();
    const hides = (value: string) => value === "hidden" || value === "clip";
    const root = document.documentElement;
    // The page is asked to scroll, so a page that hides its overflow is not reported.
    const start = { x: scrollX, y: scrollY };
    window.scrollTo({ left: root.scrollWidth, top: start.y, behavior: "instant" });
    const sideways = scrollX;
    window.scrollTo({ left: start.x, top: start.y, behavior: "instant" });
    if (sideways > 1) found.add(`page scrolls sideways by ${Math.round(sideways)}px`);
    const name = (element: Element) =>
      `${element.tagName.toLowerCase()}${Array.from(element.classList).slice(0, 2).map((value) => `.${value}`).join("")}`;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      const text = node.textContent?.replace(/\s+/g, " ").trim();
      if (!parent || !text || parent.closest("script, style, noscript, option, svg")) continue;
      if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      let lines = Array.from(range.getClientRects()).filter((line) => line.width > 1 && line.height > 1);
      // An absolute box answers to its positioned ancestor, not to the boxes between.
      let free = false;
      for (let box: Element | null = parent; box && lines.length > 0; box = box.parentElement) {
        const style = getComputedStyle(box);
        const between = free && style.position === "static";
        if (style.position === "absolute") free = true;
        else if (!between) free = false;
        if (between) continue;
        if (style.display === "contents") continue;
        const edge = box.getBoundingClientRect();
        // A box of a pixel or two holds text for a screen reader only.
        if (edge.width <= 2 || edge.height <= 2) break;
        const left = edge.left + box.clientLeft;
        const top = edge.top + box.clientTop;
        const right = left + box.clientWidth;
        const bottom = top + box.clientHeight;
        const across = hides(style.overflowX) && style.textOverflow !== "ellipsis";
        const down = hides(style.overflowY) && style.webkitLineClamp === "none";
        // A font box is taller than a tight line, so a sliver above or below is not a cut.
        const within = (line: DOMRect) =>
          line.right > left && line.left < right && line.bottom > top && line.top < bottom;
        const past = (line: DOMRect) =>
          (across && (line.left < left - 1 || line.right > right + 1)) ||
          (down && (line.top < top - line.height / 4 || line.bottom > bottom + line.height / 4));
        // Some of the text shows and some does not. Text that stands wholly outside is a slide.
        const cut = lines.some(within) && lines.some(past);
        if (cut) {
          found.add(`"${text.slice(0, 40)}" cut by ${name(box)}`);
          break;
        }
        // Past a box that scrolls, or one that cuts on purpose, the text owes nothing.
        const scrolls =
          (/(auto|scroll)/.test(style.overflowX) && box.scrollWidth > box.clientWidth) ||
          (/(auto|scroll)/.test(style.overflowY) && box.scrollHeight > box.clientHeight);
        if (scrolls || (hides(style.overflowX) && !across) || (hides(style.overflowY) && !down)) break;
        // A line that this box hides whole is not on the screen for the boxes outside it.
        if (hides(style.overflowX) || hides(style.overflowY)) lines = lines.filter(within);
        if (style.position === "fixed") break;
      }
    }
    // A closed menu paints its chosen option, which is no text node of the menu.
    const pen = document.createElement("canvas").getContext("2d");
    for (const menu of Array.from(document.querySelectorAll("select"))) {
      const chosen = menu.selectedOptions[0]?.label.trim();
      if (!pen || !chosen || menu.multiple || menu.size > 1) continue;
      if (!menu.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const style = getComputedStyle(menu);
      if (style.textOverflow === "ellipsis") continue;
      pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room = menu.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (room > 2 && pen.measureText(chosen).width > room + 1) found.add(`"${chosen.slice(0, 40)}" cut by ${name(menu)}`);
    }
    return Array.from(found);
  });
}

/** Hold one settled screen to the rules. */
export async function expectScreenRules(page: Page, options: ScreenRuleOptions = {}): Promise<void> {
  await expect(async () => {
    expect(await coveredControls(page.locator(CONTROLS), options), "controls covered by something else").toEqual([]);
    expect(await priceContradictions(page), '"no prices" beside a shown price').toEqual([]);
    expect(await unfitContent(page), "content that does not fit").toEqual([]);
  }).toPass({ timeout: 10_000 });
}
