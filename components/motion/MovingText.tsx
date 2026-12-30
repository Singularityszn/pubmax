"use client";

import { useLayoutEffect, useRef } from "react";

import { plainGlyphs, playTextChange, readGlyphs, type Glyph } from "@/lib/textMotion";

/**
 * One line of plain text that shows its change. `morph` slides the letters two
 * words share. `roll` turns each changed digit like a counter. `still` changes
 * at once, for a figure that follows a drag.
 */
export default function MovingText({ children, mode = "morph", still = false }: {
  children: string;
  mode?: "morph" | "roll";
  still?: boolean;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const shown = useRef<{ text: string; glyphs: Glyph[] } | null>(null);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const last = shown.current;
    shown.current = { text: children, glyphs: mode === "roll" ? plainGlyphs(children) : readGlyphs(node) };
    if (still || !last || last.text === children) return;
    return playTextChange(node, last.glyphs, mode);
  }, [children, mode, still]);
  return <span ref={element} style={{ display: "inline-block", whiteSpace: mode === "roll" ? "nowrap" : undefined }}>{children}</span>;
}
