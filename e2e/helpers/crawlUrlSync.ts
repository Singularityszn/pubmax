import type { Page } from "@playwright/test";

export async function advanceUrlSync(page: Page): Promise<void> {
  // Fire the pending URL write without simulating a second of map animation.
  await page.clock.fastForward(1_000);
}
