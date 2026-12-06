// TWO LISTS OF HOSTS WE MAY NOT READ, AND THEY HAVE TO SAY THE SAME THING.
//
// lib/harvest/sourcePolicy.ts names the refused Mitchells & Butlers brand
// domains; scripts/build_price_estimate_baselines.mjs restates them because it
// is a plain-node CLI that cannot import TypeScript. Its own comment already
// promised a fence held the two in step, and there was none. This is it.

import { describe, expect, it } from "vitest";

import { REFUSED_ESTATE_HOSTS, isHarvestableOperatorUrl } from "@/lib/harvest/sourcePolicy";
import { REFUSED_HOSTS, isRefusedEstimateHost } from "../scripts/build_price_estimate_baselines.mjs";

describe("the hosts a refused estate publishes on", () => {
  it("is the same set in the policy table and in the estimate baseline builder", () => {
    expect(new Set(REFUSED_HOSTS)).toEqual(new Set(REFUSED_ESTATE_HOSTS));
    for (const host of REFUSED_ESTATE_HOSTS) {
      expect(isRefusedEstimateHost(host), host).toBe(true);
    }
    for (const host of [
      "nicholsonspubs.co.uk",
      "emberinns.co.uk",
      "oneills.co.uk",
      "sizzlingpubs.co.uk",
      "vintageinn.co.uk",
      "stonehouserestaurants.co.uk",
    ]) {
      expect(isRefusedEstimateHost(host), host).toBe(false);
    }
  });

  it("stops a refused brand domain arriving wearing one pub's own name", () => {
    for (const host of REFUSED_ESTATE_HOSTS) {
      expect(isHarvestableOperatorUrl(`https://www.${host}/pubs/somewhere`), host).toBe(false);
    }
  });

  it("still admits an ordinary pub's own site", () => {
    expect(isHarvestableOperatorUrl("https://www.edinborocastlepub.co.uk/")).toBe(true);
  });
});
