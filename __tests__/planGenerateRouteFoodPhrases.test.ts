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

  function prepare(input: unknown) {
    return preparePlanGeneration(new Request("http://localhost/api/plans/generate", {
      method: "POST", body: JSON.stringify(input),
    }), PLAN_GENERATION_TEST_NOW);
  }

  const laterMeals = [
    "a serving to share later", "a serving weighing 200g later",
    "two servings to share later", "two servings weighing 200g later",
  ];
  const amenities = ["beer", "soft drinks", "locally brewed craft beverages", "beer & pizza"].flatMap((item) =>
    ["", "each regularly ", "with 2 bars ", "with a terrace and a garden "].map((prefix) => `${prefix}serving ${item}`));

  it.each([
    ...laterMeals.map((preference) => ({ preference, location: "3 pubs in Clapham", join: ", " })),
    ...amenities.map((preference) => ({ preference, location: "3 pubs in Soho", join: " " })),
  ])("keeps the route budget separate from $preference", async ({ preference, location, join }) => {
    const budget = "under£20 per person";
    const requests = [
      { query: `${location}${join}${preference}, ${budget}` },
      { query: `${location}, ${budget}, ${preference}` },
      ...[`${preference}, ${budget}`, `${budget}, ${preference}`]
        .filter((field) => field.length <= 40)
        .map((field) => ({ query: "3 pubs in Clapham", context: { foodNeeds: [field] } })),
      ...(preference.length <= 40 ? [
        { query: "3 pubs in Clapham", context: { foodNeeds: [preference, budget] } },
        { query: "3 pubs in Clapham", context: { foodNeeds: [budget, preference] } },
      ] : []),
    ];
    const clock = vi.spyOn(Date, "now").mockReturnValue(PLAN_GENERATION_TEST_NOW);
    try {
      for (const input of requests) {
        const label = JSON.stringify(input);
        expect(await prepare(input), label).toMatchObject({ prepared: { context: { budgetLimitPence: 2000 } } });
        const { status, body } = await generate(input);
        if (input.query.includes("soft drinks")) {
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

  const portions = [
    "One slice under £10 in Soho", "One portion under £10 in Soho",
    "£10 for one slice in Soho", "£10 for one portion in Soho",
    "2 slices under £10 in Soho", "2 portions under £10 in Soho",
  ].flatMap((phrase) => [
    { query: phrase },
    { query: "3 pubs in Clapham", context: { foodNeeds: [phrase] } },
  ]);

  const coordinated = [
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
    ...["near", "where"].flatMap((modifier) =>
      [" and ", "&"].flatMap((join) => ["fish and chips"].flatMap((food) => [
        `£10 pint ${modifier} X${join}${food}`, `pint ${modifier} X${join}${food} £10`,
      ]))),
    // A food that names a pub reads like a second place after "at pub".
    "£10 pint at pub and a large pub fish and chips",
    "£10 PINT AND A SERVING OF CHIPS", "£10 PINT & FISH AND CHIPS",
    "£10 PINT AT PUB AND A CHEESE AND TOMATO PIZZA",
    "pub route budget of£20 for pint and a serving of chips",
    "route total£20 pint at pub&fish and chips",
  ].flatMap((phrase) => [
    { query: `3 pubs in Clapham, ${phrase}` },
    ...(phrase.length <= 40 ? [{ query: "3 pubs in Clapham", context: { foodNeeds: [phrase] } }] : []),
  ]);

  const meals = ["pub lunch", "bar burger"].flatMap((subject) => [
    `under £20 for a ${subject}`,
    `pubs under£20 for a ${subject}`,
    `£20 for a ${subject}`,
    `a ${subject} under£20`,
    `£10 for a pint and a ${subject}`,
    `£10 for a ${subject} and a pint`,
    `a pint and a ${subject} under£10`,
    `a ${subject} and a pint under£10`,
    `£10 for a pint & a large ${subject}`,
    `£10 for beer, a ${subject} and a pint`,
    `£10 FOR A PINT AND A ${subject.toUpperCase()}`,
  ]).flatMap((phrase) => [
    { query: `3 pubs in Clapham, ${phrase}` },
    { query: `3 pubs in Clapham ${phrase}` },
    { query: "3 pubs in Clapham", context: { foodNeeds: [phrase] } },
  ]);

  const locations = [
    ...["priced under£10", "under£10", "for £10"].flatMap((price) => [
      `pint at pub with pizza ${price}`, `pizza at pub ${price}`, `pint at pub serving pizza ${price}`,
    ]),
    ...["Rose and Crown", "Hare plus Hounds", "Fox & Hounds"].flatMap((venue) => [
      `pizza at ${venue} priced under£10`, `£10 pizza at ${venue}`, `pizza at ${venue} for £10`,
      `£5 pint at ${venue} and a pizza`,
    ]),
    "£10 for a pint from the pub and a pizza", "£10 pint from pub&half a pizza",
    "£10 half a pizza at pub", "pint at pub and half a pizza under£10",
  ].flatMap((phrase) => {
    const typed = phrase.startsWith("pizza at ") && !phrase.startsWith("pizza at pub ")
      ? phrase.replace("priced under", "under") : phrase;
    return [
      { query: `3 pubs in Clapham, ${phrase}` },
      ...(typed.length <= 40 ? [{ query: "3 pubs in Clapham", context: { foodNeeds: [typed] } }] : []),
    ];
  });

  it.each([
    { kind: "modified servings", requests: modifiedServings },
    { kind: "generic servings", requests: genericServings },
    { kind: "portions", requests: portions },
    { kind: "coordinated foods", requests: coordinated },
    { kind: "meals", requests: meals },
    { kind: "meals at a venue", requests: locations },
  ])("refuses priced $kind before venue reads or spend", async ({ requests }) => {
    for (const input of requests) {
      const label = JSON.stringify(input);
      const prepared = await prepare(input);
      if (!("response" in prepared)) throw new Error(`Expected a meal refusal for ${label}`);
      expect(prepared.response.status, label).toBe(422);
      expect(await prepared.response.json(), label).toMatchObject({ code: "MEAL_CONSTRAINTS_UNSUPPORTED" });
      const { status, body } = await generate(input);
      expect(status, label).toBe(422);
      expect(body.code, label).toBe("MEAL_CONSTRAINTS_UNSUPPORTED");
      expect(loadConciergeVenuesMock, label).not.toHaveBeenCalled();
      expect(chargedPaidLane(), label).toBe(false);
    }
  });
});
