import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { keptBackups, writeParts } from "@/scripts/lib/recoveryRepoBackup.mjs";

describe("keptBackups", () => {
  it("keeps every run through 56 days, including same-day runs", () => {
    const existing = ["2026-10-11T03-30-00.000Z", "2026-10-11T03-29-59.999Z", "2026-12-06T02-00-00.000Z", "2026-12-06T03-00-00.000Z"];
    expect(keptBackups(existing, "2026-12-06T03-30-00.000Z")).toEqual([
      "2026-12-06T03-30-00.000Z", "2026-12-06T03-00-00.000Z", "2026-12-06T02-00-00.000Z", "2026-10-11T03-30-00.000Z",
    ]);
  });

  it("ignores unrelated names and preserves future and legacy backups", () => {
    expect(keptBackups(["README.md", "2026-11-29.partial", "2027-01-01T00-00-00.000Z", "2026-11-22T03-30-00.000Z", "2026-11-21"], "2026-12-06T03-30-00.000Z")).toEqual([
      "2026-12-06T03-30-00.000Z", "2027-01-01T00-00-00.000Z", "2026-11-22T03-30-00.000Z", "2026-11-21",
    ]);
  });
});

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

  it("writes one part when the file fits exactly", () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "recovery-parts-"));
    const source = path.join(dir, "sealed");
    writeFileSync(source, randomBytes(1000));
    expect(writeParts({ sourceFile: source, destDir: path.join(dir, "out"), baseName: "x", partBytes: 1000 })).toEqual(["x.part000"]);
  });
});
