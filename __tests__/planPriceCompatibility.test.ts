import { spawnSync } from "node:child_process";
import { expect, it, vi } from "vitest";

it("initializes and parses plan prices when RegExp lookbehind is unavailable", async () => {
  const nativeRegExp = RegExp;
  const legacyRegExp = new Proxy(nativeRegExp, {
    construct(target, args) {
      const pattern = String(args[0]);
      if (pattern.includes("(?<=") || pattern.includes("(?<!")) {
        throw new SyntaxError("Lookbehind is unavailable");
      }
      return Reflect.construct(target, args);
    },
  });
  vi.stubGlobal("RegExp", legacyRegExp);
  try {
    expect(() => new RegExp("(?<!x)y")).toThrow(SyntaxError);
    vi.resetModules();
    const { planPriceLimits, planPriceSubjectText } = await import("@/lib/planPriceLimits");
    for (const rate of ["£5 pint", "pint under £ 5", "pint under5 pounds", "pint under5 quid", "a pint of Guinness under £5", "£5 for a Guinness", "Madrí under £5"]) {
      expect(planPriceLimits(`${rate} serving pizza, pub route budget of£20`))
        .toEqual({ pintCeiling: 5, routeBudgetPence: 2000 });
    }
    for (const object of ["beer", "drinks", "real ale", "cider", "soft drinks", "mixed drinks and food", "craft beverages"]) {
      for (const antecedent of ["", "each ", "one ", "two ", "each regularly ", "with a garden ", "with a sunny terrace regularly ", "with a kitchen ", "with a restaurant ", "with a rooftop ", "with 2 bars ", "with a shed "]) {
        expect(planPriceLimits(`£5 pint at X ${antecedent}serving ${object}, under£20 per person`))
          .toEqual({ pintCeiling: 5, routeBudgetPence: 2000 });
      }
    }
    for (const subject of ["a serving weighing 200g", "one serving enough for two", "a generous serving suitable for sharing", "each serving weighing 200g", "a 200g serving weighing 200g", "one warm serving weighing 200g", "one serving containing nuts", "a softly warmed generous serving containing nuts"]) {
      expect(planPriceSubjectText(`£10 pint at X&${subject}`)).toContain(`&${subject}`);
      expect(planPriceSubjectText(`${subject} under£10`)).toBe(`${subject} under£10`);
    }
    expect(planPriceSubjectText("£10 pint at X and servings to share"))
      .toContain("and servings to share");
    expect(planPriceSubjectText("£10 pint at X and 2 servings for two"))
      .toContain("and 2 servings for two");
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

it("keeps limits attached to a pint or the whole crawl", async () => {
  const { planPriceLimits } = await import("@/lib/planPriceLimits");
  for (const words of ["max 6 a pint", "keep the pints under £6", "under £6 for the pints", "£6 max", "£6 or less",
    "£6 max tonight", "£6 or less for a pint", "£6 max each pint", "£6 max in Camden", "£6 budget per pint",
    "Guinness in Soho under £6", "Camden Hells in Camden under £6", "Guinness in Soho for under £6",
    "Guinness stout in Camden under £6", "Camden Hells lager in Soho under £6", "Neck Oil IPA under £6", "£6 for a Guinness stout"]) {
    expect(planPriceLimits(words), words).toEqual({ pintCeiling: 6, routeBudgetPence: null });
  }
  for (const words of ["£8 max in total", "£8 in total", "Guinness in Soho under £8 total", "Guinness stout in Camden under £8 total",
    "pints in Soho under £8 in total", "£8 max for the whole night", "a total of £8 max",
    "£8 or less per person", "£8 max each", "£8 a head", "£8 budget", "£8 budget each", "£8 budget for the night", "I've got £8"]) {
    expect(planPriceLimits(words), words).toEqual({ routeBudgetPence: 800, pintCeiling: null });
  }
  for (const words of ["budget £20, max 6 a pint", "£6 or less a pint, under £20", "£20 budget and pints under £6",
    "Guinness in Camden under £6, £20 in total", "Guinness in Camden under £6, £20 route budget",
    "Guinness stout in Camden under £6, £20 in total"]) {
    expect(planPriceLimits(words), words).toEqual({ pintCeiling: 6, routeBudgetPence: 2000 });
  }
  for (const words of ["£8 budget for food", "£8 max for chips", "£8 food budget", "I've got £8 for pizza"]) {
    expect(planPriceLimits(words), words).toEqual({ pintCeiling: null, routeBudgetPence: null });
  }
});

it("parses long measurement antecedents without blocking the public price parser", () => {
  const queries = ["1g ", "1 g "].map((measure) =>
    `with one ${measure.repeat(30)}at X serving beer, under£20 per person`);
  // The package is CommonJS, so tsx compiles the module to CJS. An ESM import
  // of it sees named exports only on newer Node 22s; require reads them on all.
  const result = spawnSync(process.execPath, ["--import", "tsx", "-e", `
    const { planPriceLimits } = require("./lib/planPriceLimits.ts");
    const queries = JSON.parse(process.argv[1]);
    process.stdout.write(JSON.stringify(queries.map((query) => planPriceLimits(query))));
  `, JSON.stringify(queries)], { encoding: "utf8", timeout: 5000 });
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual([
    { pintCeiling: null, routeBudgetPence: 2000 },
    { pintCeiling: null, routeBudgetPence: 2000 },
  ]);
});
