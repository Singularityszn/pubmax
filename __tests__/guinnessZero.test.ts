import { describe, expect, it } from "vitest";

import { guinnessZeroServing, isGuinnessZero } from "@/lib/guinnessZero";

const serving = (servingSize: string | undefined, drinkLabel = "Guinness 0.0", assumedPint?: true) =>
  guinnessZeroServing({ servingSize, drinkLabel, assumedPint })?.label ?? null;

describe("Guinness 0.0 servings", () => {
  it("calls a serving a pint only when the menu does, and never a can", () => {
    expect(serving("Pint")).toBe("Pint");
    expect(serving("Pint", "Guinness 0.0", true)).toBe("Size not stated");
    expect(serving("Pint (assumed)")).toBe("Size not stated");
    expect(serving("Not stated")).toBe("Size not stated");
    expect(serving(undefined)).toBe("Size not stated");
    for (const part of ["2/3 pint", "1/3 pint", "1/4 pint", "3/2 pint", "⅛ pint", "1½ pint", "0.5 pint", "2 pints", "Third of a pint", "Five pints", "2/3 of 1 pint", "1 1/2 pints", "1 pint + 1 pint", "Pint & half", "0 pints", "Zero pints"]) expect(serving(part)).toBe("Not one pint");
    for (const one of ["1 pint", "1.0 pint", "One pint", "A full pint", "Pint (568ml)"]) expect(serving(one)).toBe("Pint");
    for (const half of ["Half pint", "Half a pint", "½ pint", "1/2 pint"]) expect(serving(half)).toBe("Half pint");
    expect(serving(undefined, "Guinness 0.0 Pint")).toBe("Pint");
    expect(serving(undefined, "Guinness Zero Pint")).toBe("Pint");
    for (const none of ["Guinness 0.0 0 pints", "Guinness 0.0 zero pints", "0 pints Guinness 0.0"]) expect(serving(undefined, none)).toBe("Not one pint");
    expect(serving("568ml")).toBe("Pint");
    expect(serving(undefined, "Guinness 0.0% 568ml")).toBe("Pint");
    expect(serving("568ml can")).toBe("568 ml can");
    expect(serving("568ml", "Guinness 0.0 Micro Draught")).toBe("568 ml");
    expect(serving("538ml")).toBe("538 ml");
    expect(serving("538ml can")).toBe("538 ml can");
    expect(serving("Not stated", "Guinness 0.0% Micro Draught Can")).toBe("Can");
    for (const both of ["Pint Can", "Pint/Can", "Pint bottle"]) expect(serving(both)).toBeNull();
    expect(serving("Pint", "Guinness 0% Micro Draught")).toBeNull();
  });

  it("reads only the 0.0, never the stout or a line it shares", () => {
    for (const name of ["Guinness 0.0", "GUINNESS 0.0%", "Guiness Zero", "Guinness (Alcohol Free)"]) expect(isGuinnessZero(name)).toBe(true);
    for (const name of ["Guinness", "Guinness 4.0%", "Guinness Zero 0.5%", "Heineken 0.0", "Baby Guinness 0.0"]) expect(isGuinnessZero(name)).toBe(false);
  });
});
