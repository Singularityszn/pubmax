/** A canvas has no inherited font. Read the same stacks as the surrounding page. */
export function canvasFonts(host: Element = document.documentElement) {
  const style = getComputedStyle(host);
  const body = style.getPropertyValue("--font-body").trim() || "sans-serif";
  const display = style.getPropertyValue("--font-display").trim() || body;
  return { body, display };
}

/** Load the ranges that the picture needs before baking the text into pixels. */
export async function loadCanvasFonts(fonts: ReturnType<typeof canvasFonts>, heading: string, copy: string) {
  if (!document.fonts?.load) return;
  await Promise.allSettled([
    document.fonts.load(`700 1em ${fonts.display}`, heading),
    document.fonts.load(`700 1em ${fonts.body}`, copy),
  ]);
}
