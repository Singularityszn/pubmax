import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  readValidatedMenuPageCache,
  writeMenuPageCache,
} from "@/scripts/lib/harvestMenuCache.mjs";

const REQUESTED_URL = "https://www.greeneking.co.uk/pub/menu";
const FINAL_URL = `${REQUESTED_URL}?canonical=1`;
const temporaryRoots: string[] = [];

function fixturePath() {
  const root = mkdtempSync(join(tmpdir(), "pubmax-menu-cache-"));
  temporaryRoots.push(root);
  mkdirSync(root, { recursive: true });
  return { root, markdownPath: join(root, "menu.md") };
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("harvest menu cache binding", () => {
  it("misses a torn pair whose markdown changed after metadata committed", async () => {
    const { markdownPath } = fixturePath();
    writeMenuPageCache({
      requestedUrl: REQUESTED_URL,
      markdownPath,
      page: { markdown: "## Drinks\nDiet Coke £3.20", finalUrl: FINAL_URL },
    });
    writeFileSync(markdownPath, "## Drinks\nDiet Coke £99.00\n");
    const validateResolvedMenuUrl = vi.fn(async (_requested: string, final: string) => final);

    await expect(
      readValidatedMenuPageCache({
        requestedUrl: REQUESTED_URL,
        markdownPath,
        validateResolvedMenuUrl,
      }),
    ).resolves.toBeNull();
    expect(validateResolvedMenuUrl).not.toHaveBeenCalled();
  });
});
