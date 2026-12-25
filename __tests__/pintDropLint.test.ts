import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({ cwd: process.cwd() });

async function violations(code: string, file: string, rule: string) {
  const results = await eslint.lintText(code, { filePath: path.resolve(file) });
  return results.flatMap((result) => result.messages.filter((message) => message.ruleId === rule));
}

describe("the drop lane is read once", () => {
  const imports = (code: string, file = "components/map/usePintDrops.ts") =>
    violations(code, file, "pint-drop/imports");

  it.each([
    'import { provisionalPriceDrop } from "@/lib/venues";',
    'import { mergeVenueDrops, provisionalPriceDrop as lone } from "@/lib/venues";',
    'import * as venues from "@/lib/venues";',
    'import { confirmedPriceInputFor } from "@/lib/pintDropConfirmation";',
    'export { authoritativePriceDrop } from "@/lib/venues";',
  ])("refuses a lane of its own: %s", async (code) => {
    expect(await imports(code)).toHaveLength(1);
  });

  it("lets a caller take the rest of the venue module", async () => {
    expect(await imports('import venues, { mergeVenueDrops } from "@/lib/venues";')).toEqual([]);
  });

  it("lets the one reading take every lane", async () => {
    expect(await imports('import { provisionalPriceDrop } from "@/lib/venues";', "lib/pintTrust.ts")).toEqual([]);
  });
});
