// A menu can follow the drink name with a refill offer, as in "Tea - free refills".
// The offer says how the cup is served. It does not change which drink it is.
const freeRefills = /\s*(?:[-–—]\s*free refills?|\(\s*free refills?\s*\))\s*$/i;

export function teaLabelWithoutRefills(label: string) {
  return label.replace(freeRefills, "");
}
