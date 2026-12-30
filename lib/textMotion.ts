import { prefersReducedMotion } from "@/lib/reducedMotion";

export type Glyph = { char: string; left: number; top: number; width: number; height: number };

/** The letters alone, for a change that needs no old positions. */
export function plainGlyphs(text: string): Glyph[] {
  return Array.from(text, (char) => ({ char, left: 0, top: 0, width: 0, height: 0 }));
}

/** Where each letter of an element's own text sits, measured from its box. */
export function readGlyphs(element: HTMLElement): Glyph[] {
  const node = element.firstChild;
  if (!(node instanceof Text) || typeof element.animate !== "function") return [];
  const box = element.getBoundingClientRect();
  const range = document.createRange();
  let offset = 0;
  return Array.from(node.data, (char) => {
    range.setStart(node, offset);
    offset += char.length;
    range.setEnd(node, offset);
    const rect = range.getBoundingClientRect();
    return { char, left: rect.left - box.left, top: rect.top - box.top, width: rect.width, height: rect.height };
  });
}

/** Pairs the letters two words share, in order. Each entry is the old index for a new letter, or -1. */
export function sharedLetters(before: readonly string[], after: readonly string[]): number[] {
  const rows = before.length + 1;
  const columns = after.length + 1;
  const best = Array.from({ length: rows }, () => Array<number>(columns).fill(0));
  const at = (row: number, column: number) => best[row]?.[column] ?? 0;
  for (let row = before.length - 1; row >= 0; row -= 1) {
    for (let column = after.length - 1; column >= 0; column -= 1) {
      best[row]![column] = before[row] === after[column]
        ? 1 + at(row + 1, column + 1)
        : Math.max(at(row + 1, column), at(row, column + 1));
    }
  }
  const pairs = Array<number>(after.length).fill(-1);
  let row = 0;
  let column = 0;
  while (row < before.length && column < after.length) {
    if (before[row] === after[column]) { pairs[column] = row; row += 1; column += 1; }
    else if (at(row + 1, column) >= at(row, column + 1)) row += 1;
    else column += 1;
  }
  return pairs;
}

const isDigit = (char: string | undefined): char is string => char !== undefined && /\d/.test(char);

function letter(glyph: Glyph, text = glyph.char): HTMLSpanElement {
  const span = document.createElement("span");
  span.textContent = text;
  Object.assign(span.style, {
    position: "absolute", left: `${glyph.left}px`, top: `${glyph.top}px`, height: `${glyph.height}px`,
    lineHeight: `${glyph.height}px`, whiteSpace: "pre",
  });
  return span;
}

/**
 * Plays the change from the old letters to the text now in `element`. The real
 * text stays in place, clear, so its size, meaning and accessible name never
 * wait for the motion. Returns a function that ends it early.
 */
export function playTextChange(element: HTMLElement, before: Glyph[], mode: "morph" | "roll"): () => void {
  const after = readGlyphs(element);
  if (!before.length || !after.length || prefersReducedMotion() || typeof element.animate !== "function"
    || window.matchMedia("(forced-colors: active)").matches) return () => {};
  const layer = document.createElement("span");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, { position: "absolute", inset: "0", pointerEvents: "none", color: getComputedStyle(element).color });
  const running: Animation[] = [];
  const add = (span: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) => {
    layer.append(span);
    running.push(span.animate(frames, { fill: "both", ...options }));
  };

  if (mode === "roll") {
    let turn = 0;
    for (let place = 1; place <= after.length; place += 1) {
      const glyph = after[after.length - place]!;
      const old = before[before.length - place];
      if (glyph.char === old?.char) { layer.append(letter(glyph)); continue; }
      const window = letter(glyph, "");
      Object.assign(window.style, { width: `${glyph.width}px`, overflow: "hidden" });
      const from = isDigit(old?.char) ? Number(old.char) : 0;
      const to = isDigit(glyph.char) ? Number(glyph.char) : 0;
      const step = to < from ? -1 : 1;
      const wheel = isDigit(glyph.char)
        ? Array.from({ length: Math.abs(to - from) + 1 }, (_, index) => String(from + index * step))
        : ["", glyph.char];
      const strip = document.createElement("span");
      strip.style.display = "block";
      for (const figure of wheel) {
        const line = document.createElement("span");
        line.textContent = figure || " ";
        Object.assign(line.style, { display: "block", height: `${glyph.height}px`, lineHeight: `${glyph.height}px` });
        strip.append(line);
      }
      window.append(strip);
      layer.append(window);
      const travel = -(wheel.length - 1) * glyph.height;
      running.push(strip.animate([
        { transform: "translateY(0)", filter: "blur(0)" },
        { filter: "blur(1.5px)", offset: 0.35 },
        { transform: `translateY(${travel}px)`, filter: "blur(0)" },
      ], { duration: 420, delay: turn * 60, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" }));
      turn += 1;
    }
  } else {
    const pairs = sharedLetters(before.map((glyph) => glyph.char), after.map((glyph) => glyph.char));
    before.forEach((glyph, index) => {
      if (!pairs.includes(index)) add(letter(glyph), [{ opacity: 1, filter: "blur(0)" }, { opacity: 0, filter: "blur(3px)" }], { duration: 140 });
    });
    after.forEach((glyph, index) => {
      const old = before[pairs[index] ?? -1];
      if (old) {
        add(letter(glyph), [{ transform: `translate(${old.left - glyph.left}px, ${old.top - glyph.top}px)` }, { transform: "none" }],
          { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
      } else {
        add(letter(glyph), [{ opacity: 0, filter: "blur(3px)" }, { opacity: 1, filter: "blur(0)" }], { duration: 200, delay: 120 });
      }
    });
  }

  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    layer.remove();
    element.style.removeProperty("color");
    element.style.removeProperty("position");
  };
  element.style.position = "relative";
  element.style.color = "transparent";
  element.append(layer);
  void Promise.allSettled(running.map((animation) => animation.finished)).then(end);
  return end;
}
