import { describe, expect, it } from "vitest";

import {
  loadAccountOnboardingStatus,
} from "@/lib/accountOnboardingClient";

describe("account onboarding surface", () => {
  it("returns a server handle on complete and incomplete status reads", async () => {
    const complete = async () =>
      Response.json({ complete: true, handle: "night_owl" });
    await expect(loadAccountOnboardingStatus(complete)).resolves.toEqual({
      status: "complete",
      handle: "night_owl",
    });

    const incompleteOwned = async () =>
      Response.json({ complete: false, handle: "night_owl" });
    await expect(loadAccountOnboardingStatus(incompleteOwned)).resolves.toEqual({
      status: "incomplete",
      handle: "night_owl",
    });

    const fresh = async () => Response.json({ complete: false });
    await expect(loadAccountOnboardingStatus(fresh)).resolves.toEqual({
      status: "incomplete",
    });
  });
});
