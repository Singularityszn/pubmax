import { describe, expect, it, vi } from "vitest";

import {
  chargedPaidLane,
  generate,
  installPlanGenerateRouteHooks,
  loadConciergeVenuesMock,
  PLAN_GENERATION_TEST_NOW,
  preparePlanGeneration,
} from "./helpers/planGenerateRoute";
import { eachOnce } from "./helpers/eachOnce";

const COORDINATED_FOODS = [
  "a serving of chips", "fish and chips", "a cheese and tomato pizza",
  "two generous servings of chips", "a bowl of fish and chips", "half a cheese and tomato pizza",
  "one and a half servings of chips", "2/3 of fish and chips", "a large pub fish and chips",
  "cheese & tomato pizza", "cheese+tomato pizza", "cheese plus tomato pizza",
  "a burger and chips", "chips and pizza",
];

// POST /api/plans/generate: food phrases, location subjects, venue modifiers and
// priced meal subjects.
// The mocks, fixtures and hooks are shared in __tests__/helpers/planGenerateRoute.ts.
describe("POST /api/plans/generate", () => {
  installPlanGenerateRouteHooks();

  it.each([
    { query: "3 pubs in Clapham, a serving to share later, under£20 per person" },
    { query: "3 pubs in Clapham, under£20 per person, two servings weighing 200g later" },
    { query: "3 pubs in Clapham", context: { foodNeeds: ["two servings to share later", "under£20 per person"] } },
    { query: "3 pubs in Clapham", context: { foodNeeds: ["under£20 per person", "a serving weighing 200g later"] } },
  ])("keeps a later meal separate from the route budget: %j", async (input) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(PLAN_GENERATION_TEST_NOW);
    try {
      const { status, body } = await generate(input);
      expect(status, JSON.stringify(body)).toBe(200);
      expect(body.inferredContext.budgetLimitPence).toBe(2000);
      expect(body.stops).toHaveLength(3);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    "beer", "soft drinks", "locally brewed craft beverages", "beer & pizza",
  ].flatMap((item) => ["", "each regularly ", "with 2 bars ", "with a terrace and a garden "]
    .map((prefix) => `${prefix}serving ${item}`)))("keeps the route budget separate from %s", async (amenity) => {
    const requests = [
      { query: `3 pubs in Soho ${amenity}, under£20 per person` },
      { query: `3 pubs in Soho, under£20 per person, ${amenity}` },
      ...[
        `${amenity}, under£20 per person`,
        `under£20 per person, ${amenity}`,
      ].filter((field) => field.length <= 40).map((field) => ({
        query: "3 pubs in Clapham", context: { foodNeeds: [field] },
      })),
      ...(amenity.length <= 40 ? [
        { query: "3 pubs in Clapham", context: { foodNeeds: [amenity, "under£20 per person"] } },
        { query: "3 pubs in Clapham", context: { foodNeeds: ["under£20 per person", amenity] } },
      ] : []),
    ];
    const clock = vi.spyOn(Date, "now").mockReturnValue(PLAN_GENERATION_TEST_NOW);
    try {
      for (const input of requests) {
        const label = JSON.stringify(input);
        const { status, body } = await generate(input);
        if (input.query.includes("soft drinks")) {
          const prepared = await preparePlanGeneration(new Request("http://localhost/api/plans/generate", {
            method: "POST", body: label,
          }), PLAN_GENERATION_TEST_NOW);
          expect(prepared, label).toMatchObject({ prepared: { context: { budgetLimitPence: 2000 } } });
          expect(status, label).toBe(422);
          expect(body.code, label).toBe("GROUNDED_CONSTRAINTS_UNSATISFIED");
          expect(body.details.rejected.budgetEvidence, label).toBeGreaterThan(0);
        } else {
          expect(status, label).toBe(200);
          expect(body.inferredContext.budgetLimitPence, label).toBe(2000);
          expect(body.stops, label).toHaveLength(3);
        }
      }
    } finally {
      clock.mockRestore();
    }
  });

  const modifiedServings = [
    ...["about", "at least"].flatMap((qualifier) => [
      `one serving weighing ${qualifier} 200g under£10`,
      `£10 for one serving weighing ${qualifier} 200g`,
      `£10 pint at X&a serving weighing ${qualifier} 200g`,
      `pint at X&a serving weighing ${qualifier} 200g £10`,
    ]),
    "One pub in Soho, one serving weighing 200g under£10",
    "One pub in Soho, £10 for one serving weighing 200g",
    "£10 for the serving weighing 200g",
    "one serving enough for two under£10",
    "£10 for a freshly prepared serving weighing 200g",
    "with a serving weighing 200g under£10",
    "£10 for half a serving suitable for sharing",
    "£10 for a 200g serving weighing 200g",
    "a freshly prepared generous serving weighing 200g under£10",
    ...eachOnce(["weighing 200g", "suitable for sharing"], ["a serving", "2/3 servings"])
      .flatMap(([modifier, noun]) => {
        const food = `${noun} ${modifier}`;
        return [
          `${food} under£10`, `£10 for ${food}`,
          ...eachOnce([" and ", "&"], ["at", "where"]).flatMap(([join, location]) => [
            `£10 pint${join}${food}`, `pint${join}${food} £10`,
            `£10 ${food}${join}pint`, `${food}${join}pint £10`,
            `£10 pint ${location} X${join}${food}`, `pint ${location} X${join}${food} £10`,
          ]),
        ];
      }),
  ].flatMap((phrase) => [
    { query: phrase.includes("Soho") ? phrase : `3 pubs in Clapham, ${phrase}` },
    ...(phrase.length <= 40 ? [{ query: "3 pubs in Clapham", context: { foodNeeds: [phrase] } }] : []),
  ]);

  const genericServings = [
    ...[
      "One pub in Soho, one serving to share under£10",
      "£10 for a serving to share",
      "£10 pint at pub and a serving to share",
      "One pub in Soho, £10 for servings to share",
      "One pub in Soho, servings to share under£10",
    ].map((query) => ({ query })),
    ...[
      "One serving under£10 in Soho", "£10 for one serving in Soho",
      "Two servings under£10 in Soho", "£10 for two servings in Soho",
      "serving under£10", "£10 serving", "servings under£10", "£10 servings",
      "one serving 10 pounds", "one serving for 10 quid", "10 pounds for a serving",
      "one serving priced under£10", "one serving costs£10", "£10 PINT AND A SERVING",
      ...["a serving", "half a serving"].flatMap((food) => [
        `${food} under£10`, `£10 for ${food}`,
        ...[" and ", "&"].flatMap((join) => [
          `£10 pint${join}${food}`, `pint${join}${food} under£10`,
          `£10 ${food}${join}pint`, `${food}${join}pint under£10`,
          `£10 pint at pub${join}${food}`, `pint at pub${join}${food} under£10`,
        ]),
      ]),
      ...["near", "where"].flatMap((modifier) => [
        `£10 pint ${modifier} X and a serving`, `pint ${modifier} X and a serving £10`,
      ]),
      ...["to share", "for the table"].flatMap((modifier) => [
        `One pub in Soho, one serving ${modifier} under£10`,
        ...["near", "where"].flatMap((location) => [
          `£10 pint ${location} X & a serving ${modifier}`,
          `pint ${location} X & a serving ${modifier} £10`,
        ]),
      ]),
      ...eachOnce(["servings to share", "half a serving to share", "servings for the table", "half a serving for the table"], [
        (food: string) => `${food} under£10`, (food: string) => `£10 for ${food}`,
        ...[" and ", "&"].flatMap((join) => [
          (food: string) => `£10 pint${join}${food}`, (food: string) => `pint${join}${food} under£10`,
          (food: string) => `£10 ${food}${join}pint`, (food: string) => `${food}${join}pint under£10`,
          (food: string) => `£10 pint at pub${join}${food}`, (food: string) => `pint at pub${join}${food} under£10`,
        ]),
      ]).map(([food, phrase]) => phrase(food)),
    ].flatMap((phrase) => [
      { query: phrase.includes("Soho") ? phrase : `3 pubs in Clapham, ${phrase}` },
      ...(phrase.length <= 40 ? [{ query: "3 pubs in Clapham", context: { foodNeeds: [phrase] } }] : []),
    ]),
  ];

  it.each([
    { kind: "modified", requests: modifiedServings },
    { kind: "generic", requests: genericServings },
  ])("refuses priced $kind servings before venue reads or spend", async ({ requests }) => {
    for (const input of requests) {
      const { status, body } = await generate(input);
      expect.soft({ status, code: body.code }, JSON.stringify(input)).toEqual({
        status: 422, code: "MEAL_CONSTRAINTS_UNSUPPORTED",
      });
    }
    expect(loadConciergeVenuesMock).not.toHaveBeenCalled();
    expect(chargedPaidLane()).toBe(false);
  });

  const pricedMeals = [
    "One slice under £10 in Soho", "£10 for one portion in Soho",
    "2 slices under £10 in Soho", "2 portions under £10 in Soho",
    "under £20 for a pub lunch", "pubs under£20 for a bar burger", "£20 for a pub lunch", "a bar burger under£20",
    "£10 for a pint and a bar burger", "£10 for a pub lunch and a pint", "a pint and a pub lunch under£10",
    "a bar burger and a pint under£10", "£10 for a pint & a large pub lunch",
    "£10 for beer, a bar burger and a pint", "£10 FOR A PINT AND A PUB LUNCH",
    ...COORDINATED_FOODS.map((food) => `£10 ${food}`),
    ...eachOnce(COORDINATED_FOODS, [
      (food: string) => `${food} under£10`,
      ...[" and ", "&"].flatMap((join) => [
        (food: string) => `£10 pint${join}${food}`, (food: string) => `pint${join}${food} under£10`,
        (food: string) => `£10 ${food}${join}pint`, (food: string) => `${food}${join}pint under£10`,
        (food: string) => `£10 pint at pub${join}${food}`, (food: string) => `pint at pub${join}${food} under£10`,
        (food: string) => `£10 beer, ${food}${join}pint`,
      ]),
    ]).map(([food, phrase]) => phrase(food)),
    "£10 pint near X and fish and chips", "pint where X&fish and chips £10",
    // A food that names a pub reads like a second place after "at pub".
    "£10 pint at pub and a large pub fish and chips",
    "£10 PINT AND A SERVING OF CHIPS", "£10 PINT & FISH AND CHIPS",
    "£10 PINT AT PUB AND A CHEESE AND TOMATO PIZZA",
    "pub route budget of£20 for pint and a serving of chips",
    "route total£20 pint at pub&fish and chips",
  ];

  it.each([
    ...pricedMeals.map((phrase) => ({ query: phrase.includes("Soho") ? phrase : `3 pubs in Clapham, ${phrase}` })),
    { query: "3 pubs in Clapham £20 for a bar burger" },
    { query: "3 pubs in Clapham a pub lunch under£20" },
    ...[
      "£10 for one slice in Soho", "One portion under £10 in Soho",
      "pint at pub&fish and chips under£10", "£10 PINT AND A SERVING OF CHIPS",
      "£10 for a pint and a pub lunch", "a bar burger and a pint under£10",
    ].map((phrase) => ({ query: "3 pubs in Clapham", context: { foodNeeds: [phrase] } })),
    { query: "3 pubs in Clapham, pint at pub with pizza priced under£10" },
    { query: "3 pubs in Clapham, pizza at pub under£10" },
    { query: "3 pubs in Clapham, pint at pub serving pizza priced under£10" },
    { query: "3 pubs in Clapham, pizza at Rose and Crown priced under£10" },
    { query: "3 pubs in Clapham, £10 pizza at Hare plus Hounds" },
    { query: "3 pubs in Clapham, pizza at Fox & Hounds for £10" },
    { query: "3 pubs in Clapham, £5 pint at Rose and Crown and a pizza" },
    { query: "3 pubs in Clapham, £10 for a pint from the pub and a pizza" },
    { query: "3 pubs in Clapham, £10 pint from pub&half a pizza" },
    { query: "3 pubs in Clapham", context: { foodNeeds: ["£10 half a pizza at pub"] } },
    { query: "3 pubs in Clapham", context: { foodNeeds: ["pint at pub and half a pizza under£10"] } },
    { query: "3 pubs in Clapham", context: { foodNeeds: ["pizza at Fox & Hounds under£10"] } },
  ])("refuses a priced meal before loading venues or paying a provider: %j", async (input) => {
    const { status, body } = await generate(input);
    expect(status).toBe(422);
    expect(body.code).toBe("MEAL_CONSTRAINTS_UNSUPPORTED");
    expect(loadConciergeVenuesMock).not.toHaveBeenCalled();
    expect(chargedPaidLane()).toBe(false);
  });
});
