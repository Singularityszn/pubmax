import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  checkMigrationLedger,
  fetchRemoteLedger,
} from "@/scripts/lib/migrationLedger.mjs";

const dirs: string[] = [];
function repoWith(files: string[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), "ledger-"));
  dirs.push(dir);
  for (const file of files) writeFileSync(path.join(dir, file), "select 1;");
  mkdirSync(path.join(dir, "rollback"));
  writeFileSync(path.join(dir, "rollback", "20260101000000_0001_a.sql"), "select 1;");
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FILES = [
  "20260705214432_0001_visit_reports.sql",
  "20260706102502_0007_pub_presence.sql",
  "20261006120000_0174_diary_entries.sql",
];

describe("the remote read", () => {
  it("fails without echoing the token", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 401 }));
    const error = await fetchRemoteLedger({ projectRef: "r", token: "sbp_secret", fetchImpl: fetchImpl as never }).catch((e) => e);
    expect(String(error.message)).toContain("401");
    expect(String(error.message)).not.toContain("sbp_secret");
  });
});

describe("checkMigrationLedger", () => {
  const env = { SUPABASE_ACCESS_TOKEN: "t" };
  it("passes when production holds everything and throws naming what it lacks", async () => {
    const directory = repoWith(FILES);
    const all = vi.fn(async () => Response.json(["0001_visit_reports", "0007_pub_presence", "0174_diary_entries"].map((name) => ({ name }))));
    await expect(checkMigrationLedger({ directory, env, fetchImpl: all as never })).resolves.toMatchObject({ missing: [] });
    const some = vi.fn(async () => Response.json([{ name: "0001_visit_reports" }]));
    await expect(checkMigrationLedger({ directory, env, fetchImpl: some as never })).rejects.toThrow(/lacks 2 migration[\s\S]*0174_diary_entries/);
  });
});
