

// The four sub-surface lines that share sculpted corridors through central
// London. Order here IS the fan order (top-to-bottom on the offset axis), so
// it's stable and reviewable in one place. Names match the `line` property in
// tfl_lines.json exactly.
const SUBSURFACE_FAN_ORDER = [
  "Metropolitan",
  "Circle",
  "Hammersmith & City",
  "District",
] as const;

// The offset index for a line name within the fan: its position in
// SUBSURFACE_FAN_ORDER re-centred around zero so the group fans symmetrically
// about the true alignment (…-1.5, -0.5, 0.5, 1.5). Any line NOT in the fan
// group returns 0 (drawn centred). Deterministic and pure.
export function offsetIndexForLine(line: string): number {
  const idx = SUBSURFACE_FAN_ORDER.indexOf(line as (typeof SUBSURFACE_FAN_ORDER)[number]);
  if (idx === -1) return 0;
  const centre = (SUBSURFACE_FAN_ORDER.length - 1) / 2;
  return idx - centre;
}
