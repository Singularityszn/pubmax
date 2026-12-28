import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
  it.each([undefined, "not a date", "2999-01-01T00:00:00.000Z"])("refuses an unproven observation time (%s)", async (observedAt) => {
    const { markdownPath } = fixturePath();
    const requestedUrl = REQUESTED_URL;
    writeMenuPageCache({ requestedUrl, markdownPath, page: { markdown: "Lager £5", finalUrl: FINAL_URL } });
    const path = `${markdownPath}.source.json`;
    const metadata = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...metadata, observedAt }));
    const read = await readValidatedMenuPageCache({
      requestedUrl, markdownPath, validateResolvedMenuUrl: async () => FINAL_URL,
    });
    expect(read).toBeNull();
  });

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
