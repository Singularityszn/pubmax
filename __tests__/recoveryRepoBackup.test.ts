import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { writeParts } from "@/scripts/lib/recoveryRepoBackup.mjs";

describe("writeParts", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("splits under the part size and the parts reassemble to the checksummed file", () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "recovery-parts-"));
    const source = path.join(dir, "sealed");
    const bytes = randomBytes(2500);
    writeFileSync(source, bytes);
    const out = path.join(dir, "out");

    const parts = writeParts({ sourceFile: source, destDir: out, baseName: "pubmax.dump.age", partBytes: 1000 });

    expect(parts).toEqual(["pubmax.dump.age.part000", "pubmax.dump.age.part001", "pubmax.dump.age.part002"]);
    const files = parts.map((part) => readFileSync(path.join(out, part)));
    expect(files.every((file) => file.length <= 1000)).toBe(true);
    expect(Buffer.concat(files).equals(bytes)).toBe(true);
    const sums = readFileSync(path.join(out, "SHA256SUMS"), "utf8");
    expect(sums).toContain(`${createHash("sha256").update(bytes).digest("hex")}  pubmax.dump.age\n`);
    expect(sums).toContain(`${createHash("sha256").update(files[1]!).digest("hex")}  pubmax.dump.age.part001\n`);
    expect(readdirSync(out).sort()).toEqual([...parts, "SHA256SUMS"].sort());
  });
});
