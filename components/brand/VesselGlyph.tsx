import type { SVGProps } from "react";

export type VesselKind = "beer" | "wine" | "cocktail" | "af" | "coffee";

const vessels: Record<VesselKind, string> = {
  beer: '<path fill="#EC5677" d="M34 38h32l-4 35H38z"/><path fill="#F0DCCB" d="M31 36c0-5 4-8 8-7 2-6 9-7 13-3 5-3 11 0 11 5 5-1 8 3 7 7z"/><path d="M34 39l4 34h24l4-34M42 46l2 19M58 46l-2 19"/>',
  wine: '<path fill="#EC5677" d="M31 34h38c0 17-8 24-19 24S31 51 31 34z"/><path d="M31 29h38v5c0 17-8 24-19 24S31 51 31 34zM50 58v16M39 75h22"/>',
  cocktail: '<path fill="#EC5677" d="M28 37h44L50 58z"/><path d="M25 33h50L50 58zM50 58v17M39 75h22M57 31l9-11"/><circle cx="69" cy="19" r="5" fill="#078673"/>',
  af: '<path fill="#078673" d="M35 39h30l-4 35H39z"/><path d="M32 29h36l-7 45H39zM37 39h26M46 29l9-12"/><circle cx="62" cy="25" r="8" fill="#F0DCCB"/><path d="M57 25h10"/>',
  coffee: '<path fill="#EC5677" d="M31 38h34v20c0 9-7 15-17 15S31 67 31 58z"/><path d="M31 38h34v20c0 9-7 15-17 15S31 67 31 58zM65 42h5c9 0 9 15-5 15M30 76h38M43 31c-4-4 4-6 0-10M54 31c-4-4 4-6 0-10"/>',
};

export function vesselArtwork(kind: VesselKind, arch = false): string {
  return `${arch ? '<path d="M15 85V42a35 35 0 0 1 70 0v43z" fill="#F0DCCB" stroke="#0B2E28" stroke-width="3"/>' : ""}<g stroke="#0B2E28" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none">${vessels[kind]}</g>`;
}

export function VesselGlyph({ kind, arch = false, ...props }: SVGProps<SVGSVGElement> & { kind: VesselKind; arch?: boolean }) {
  return <svg viewBox="0 0 100 100" aria-hidden="true" {...props} dangerouslySetInnerHTML={{ __html: vesselArtwork(kind, arch) }} />;
}
