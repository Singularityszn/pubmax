import { test as base } from "./ownClientIp";
import { completeRealPlanHostOnboarding, seedRealPlanHost } from "./realPlanAuth";

export { expect } from "./ownClientIp";

const REAL_PLAN_AUTH_TAG = "@disposable-plan-auth";

type RealPlanHost = Awaited<ReturnType<typeof seedRealPlanHost>> & { handle: string };

// A signed-in save needs an account the server verifies, and the keyless server
// verifies none. A test tagged @disposable-plan-auth runs on the disposable Plan
// auth runner (scripts/e2e/run-disposable-plan-auth.mjs) and starts on /plan as
// a genuine account with a claimed handle. `planHost` names that account.
export const test = base.extend<{ realPlanAccount: RealPlanHost | null; planHost: RealPlanHost }>({
  // Setup and cleanup have their own budget, so a slow runner cannot spend the journey's time.
  realPlanAccount: [async ({ page }, provide, testInfo) => {
    if (!testInfo.tags.includes(REAL_PLAN_AUTH_TAG)) {
      await provide(null);
      return;
    }
    const host = await seedRealPlanHost(page);
    try {
      const handle = await completeRealPlanHostOnboarding(page);
      await provide({ ...host, handle });
    } finally {
      await host.cleanup();
    }
  }, { auto: true, timeout: 30_000 }],
  planHost: async ({ realPlanAccount }, provide) => {
    if (!realPlanAccount) throw new Error(`planHost needs the ${REAL_PLAN_AUTH_TAG} tag.`);
    await provide(realPlanAccount);
  },
});
