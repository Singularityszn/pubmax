import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";

import { publishStagedDirectory } from "../scripts/lib/atomicDirectoryPublish.mjs";
import { defined } from "@/__tests__/helpers/defined";

const roots: string[] = [];

async function fixture(): Promise<{ target: string; staged: string }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "uk-base-publish-"));
  roots.push(root);
  const target = path.join(root, "uk_base");
  const staged = path.join(root, ".uk_base-stage");
  await fs.mkdir(target);
  await fs.mkdir(staged);
  await fs.writeFile(path.join(target, "README.md"), "hand written");
  const oldGeneration = "aaaaaaaaaaaaaaaa";
  const oldPack = path.join(target, "packs", oldGeneration);
  await fs.mkdir(oldPack, { recursive: true });
  await fs.writeFile(
    path.join(target, "manifest.json"),
    JSON.stringify({
      version: 1,
      shards: [
        {
          id: "old",
          core: false,
          url: `/data/uk_base/packs/${oldGeneration}/old.json`,
          count: 1,
          bbox: [-1, 53, 0, 54],
        },
      ],
    }),
  );
  await fs.writeFile(path.join(oldPack, "old.json"), "old shard");
  await fs.writeFile(path.join(target, "legacy.json"), "legacy shard");
  return { target, staged };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("publishStagedDirectory", () => {
  it("requires and publishes the reviewed lookup before replacing the manifest", async () => {
    const { target, staged } = await fixture();
    const oldManifest = await fs.readFile(path.join(target, "manifest.json"), "utf8");
    await fs.writeFile(path.join(staged, "manifest.json"), JSON.stringify({
      version: 1, urlPrefix: "/data/uk_base/", shards: [],
    }));
    const options = { stagedDir: staged, targetDir: target, requiredFiles: ["manifest.json", "curated-reviewed-keys.json"] };
    await expect(publishStagedDirectory(options)).rejects.toThrow();
    expect(await fs.readFile(path.join(target, "manifest.json"), "utf8")).toBe(oldManifest);
    await fs.writeFile(path.join(staged, "curated-reviewed-keys.json"), '{"venue-a":["venue-uk-1"]}');
    await publishStagedDirectory(options);
    const manifest = JSON.parse(await fs.readFile(path.join(target, "manifest.json"), "utf8"));
    expect(manifest.curatedReviewedLookupDigest).toBe("799bcd9830ad452835bf186adcac818034ba30d21467f71adb883e9858dab782");
    expect(JSON.parse(await fs.readFile(path.join(target, "curated-reviewed-keys.json"), "utf8")))
      .toEqual({ "venue-a": ["venue-uk-1"] });
  });

  it("publishes a complete staged pack while preserving the handwritten README", async () => {
    const { target, staged } = await fixture();
    await fs.writeFile(
      path.join(staged, "manifest.json"),
      JSON.stringify({
        version: 1,
        urlPrefix: "/data/uk_base/",
        shards: [
          {
            id: "cell",
            core: false,
            count: 1,
            bbox: [-1, 53, 0, 54],
          },
        ],
      }),
    );
    await fs.writeFile(path.join(staged, "cell.json"), "new cell");

    await publishStagedDirectory({
      stagedDir: staged,
      targetDir: target,
      requiredFiles: ["manifest.json"],
    });

    expect(await fs.readFile(path.join(target, "README.md"), "utf8")).toBe("hand written");
    const manifest = JSON.parse(
      await fs.readFile(path.join(target, "manifest.json"), "utf8"),
    ) as {
      urlPrefix: string;
      shards: Array<{ id: string; url?: string }>;
    };
    expect(manifest.urlPrefix).toMatch(
      /^\/data\/uk_base\/packs\/[a-f0-9]{16}\/$/,
    );
    expect(manifest.shards[0]).not.toHaveProperty("url");
    expect(manifest).not.toHaveProperty("previousGenerations");
    expect(
      await fs.readFile(
        path.join(
          target,
          `${manifest.urlPrefix}${defined(manifest.shards[0]).id}.json`.replace(
            "/data/uk_base/",
            "",
          ),
        ),
        "utf8",
      ),
    ).toBe("new cell");
    const generations = await fs.readdir(path.join(target, "packs"));
    expect(generations).toEqual([
      manifest.urlPrefix.split("/")[4],
    ]);
    await expect(fs.access(path.join(target, "legacy.json"))).rejects.toThrow();
    await expect(fs.access(staged)).rejects.toThrow();
  });

  it("leaves the current pack untouched when the staged pack is incomplete", async () => {
    const { target, staged } = await fixture();

    await expect(
      publishStagedDirectory({
        stagedDir: staged,
        targetDir: target,
        requiredFiles: ["manifest.json"],
      }),
    ).rejects.toThrow();

    const manifest = JSON.parse(
      await fs.readFile(path.join(target, "manifest.json"), "utf8"),
    ) as { shards: Array<{ url: string }> };
    expect(defined(manifest.shards[0]).url).toBe(
      "/data/uk_base/packs/aaaaaaaaaaaaaaaa/old.json",
    );
    expect(
      await fs.readFile(
        path.join(target, "packs", "aaaaaaaaaaaaaaaa", "old.json"),
        "utf8",
      ),
    ).toBe("old shard");
    expect(await fs.readFile(path.join(target, "README.md"), "utf8")).toBe("hand written");
  });
});
