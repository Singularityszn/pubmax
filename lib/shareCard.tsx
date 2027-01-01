import "server-only";

import { sharePicture } from "@/lib/sharePicture.server";
import type { ReactNode } from "react";

import { loadOgFonts, OG_FONT_FAMILY, OG_SIZE } from "@/lib/ogBrand";

/** The bottle-green night palette of the pub share cards. */
export const NIGHT = {
  ground: "#0d322b",
  raised: "#134238",
  street: "#17493e",
  river: "#1d5a5c",
  line: "rgba(255,255,255,0.14)",
  cream: "#fff4e3",
  soft: "#b9cfc4",
  mint: "#a3efcf",
  pink: "#ff607c",
  onPink: "#10241d",
} as const;

/** A quiet street pattern. It is a drawing, not a map of the place. */
function Streets() {
  return (
    <svg width={760} height={630} viewBox="0 0 760 630" fill="none" style={{ position: "absolute", top: 0, right: 0 }}>
      <path d="M800 330 C640 350 600 470 470 520 S300 600 280 680" stroke={NIGHT.river} strokeWidth={86} />
      <g stroke={NIGHT.street} strokeLinecap="round">
        <path d="M120 -20 L330 250 L420 680" strokeWidth={14} />
        <path d="M-20 210 L330 250 L800 90" strokeWidth={14} />
        <path d="M470 -20 L560 170 L640 680" strokeWidth={10} />
        <path d="M250 -20 L300 90 L800 -10 M150 20 L60 220 L130 420 L380 460 M330 250 L610 330 L800 250" strokeWidth={7} />
        <path d="M60 220 L210 330 L130 420 M210 330 L350 340 M420 230 L450 290 M680 130 L700 290 M300 90 L395 235 M610 330 L800 460" strokeWidth={5} />
      </g>
    </svg>
  );
}

function CardWordmark() {
  return (
    <div style={{ display: "flex", fontSize: 40, fontWeight: 700, letterSpacing: -2.5, color: NIGHT.cream }}>
      PUBMAX<span style={{ color: NIGHT.pink }}>X</span>
    </div>
  );
}

/** The card font has no "ŷ" or "ō". The renderer would fetch such a letter from the web, so it is drawn without its accent. */
function cardLetters(text: string) {
  return text.replace(/[^\u0000-\u00ff]/g, (letter) => letter.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC"));
}

/**
 * Text that wraps by word. The renderer measures the joined "tt" and the kerned "To"
 * of the display face too wide, which leaves a gap, so each letter is its own box.
 */
export function CardWords({ children, size, stop }: { children: string; size: number; stop?: boolean }) {
  const words = cardLetters(children).split(" ");
  return (
    <div style={{ display: "flex", flexWrap: "wrap", columnGap: size * 0.24, color: NIGHT.cream, fontSize: size, fontWeight: 700, letterSpacing: size * -0.04, lineHeight: 1.06 }}>
      {words.map((word, index) => (
        <div key={index} style={{ display: "flex" }}>
          {[...word].map((letter, letterIndex) => <span key={letterIndex}>{letter}</span>)}
          {stop && index === words.length - 1 ? <span style={{ color: NIGHT.pink }}>.</span> : null}
        </div>
      ))}
    </div>
  );
}

/** A heading that ends on the pink full stop. */
export function CardHeading({ children, size }: { children: string; size: number }) {
  return <CardWords size={size} stop>{children}</CardWords>;
}

export function CardKicker({ children }: { children: string }) {
  return (
    <div style={{ display: "flex", color: NIGHT.mint, fontSize: 24, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase", marginBottom: 14 }}>
      {cardLetters(children)}
    </div>
  );
}

/** The selected price pin of the map. */
export function PricePin({ children }: { children: string }) {
  return (
    <div style={{ display: "flex", position: "relative" }}>
      <div style={{ position: "absolute", left: 74, bottom: -15, width: 44, height: 44, background: NIGHT.pink, borderRadius: 8, transform: "rotate(45deg)", display: "flex" }} />
      <div style={{ display: "flex", padding: "12px 44px 16px", borderRadius: 999, background: NIGHT.pink, color: NIGHT.onPink, fontSize: 118, fontWeight: 700, letterSpacing: -6, lineHeight: 1 }}>
        {children}
      </div>
    </div>
  );
}

export function shareCard(children: ReactNode, headers: Record<string, string>) {
  return sharePicture(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", position: "relative", padding: "56px 64px", background: NIGHT.ground, fontFamily: OG_FONT_FAMILY }}>
      <Streets />
      <div style={{ position: "absolute", top: 0, left: 0, width: 1200, height: 630, display: "flex", background: "linear-gradient(90deg, #0d322b 38%, rgba(13,50,43,0) 88%)" }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <CardWordmark />
        <div style={{ display: "flex", color: NIGHT.cream, fontSize: 26, fontWeight: 500 }}>pubmaxxing.com</div>
      </div>
      {children}
    </div>,
    { ...OG_SIZE, fonts: loadOgFonts(), headers },
  );
}
