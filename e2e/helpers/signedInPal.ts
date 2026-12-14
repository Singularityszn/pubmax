import { installAuthDoubles, seedSignedIn } from "./authDoubles";
import { test as base } from "./ownClientIp";

export { expect } from "./ownClientIp";

export const test = base.extend({
  page: async ({ page }, use) => {
    await installAuthDoubles(page);
    await seedSignedIn(page, "A");
    await use(page);
  },
});
