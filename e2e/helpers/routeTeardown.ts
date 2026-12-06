import { test as base } from "@playwright/test";

/**
 * A route handler that awaits route.fetch fails with "Test ended" if the test
 * ends while that fetch is out, and outside a test that fails the worker. This
 * teardown drops in-flight handlers on every page and on the context once the
 * test body is done. A handler that fails during the test still fails it.
 */
export const test = base.extend({
  context: async ({ context }, provide) => {
    let closed = false;
    context.once("close", () => { closed = true; });
    await provide(context);
    if (closed) return;
    for (const page of context.pages()) await page.unrouteAll({ behavior: "ignoreErrors" });
    await context.unrouteAll({ behavior: "ignoreErrors" });
  },
});

export * from "@playwright/test";
