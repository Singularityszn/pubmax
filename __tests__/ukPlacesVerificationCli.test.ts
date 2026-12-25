import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function dryRun(priorDetails: number) {
  const env = { ...process.env };
  delete env.GOOGLE_PLACES_API_KEY;
  const output = execFileSync(process.execPath, [
    "--import", "tsx", "scripts/verify_london_places.mjs", "--uk-cities",
    "--dry-run", `--prior-details=${priorDetails}`,
  ], { encoding: "utf8", env });
  return JSON.parse(output.trim());
}

describe("UK city closure verification dry run", () => {
  it("plans cities in captain order without a Places key or paid calls", () => {
    const plan = dryRun(3130);
    expect(plan.cities.slice(0, 7).map((city: { id: string }) => city.id)).toEqual([
      "manchester", "birmingham", "edinburgh", "glasgow", "leeds", "bristol", "liverpool",
    ]);
    expect(plan.projectedUsd).toBeLessThanOrEqual(40);
    expect(plan.pubsConsidered).toBe(4222);
  });

  it("charges only this job when the monthly free allowance is exhausted", () => {
    const plan = dryRun(6000);
    expect(plan.pubsConsidered).toBe(2352);
    expect(plan.projectedUsd).toBe(39.984);
  });
});
