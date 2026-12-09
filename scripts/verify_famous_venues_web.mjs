#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  applyWebVerification,
  mergeWebEvidence,
  headAnchorSource,
  summarizeVerification,
  verifyRowWithWebEvidence,
} from "./verify_famous_venues.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "famous_venues");
const files = ["bars.json", "late_food.json", "restaurants.json"];

async function main() {
  const args = process.argv.slice(2);
  const index = args.indexOf("--evidence");
  const evidenceDir = index < 0 ? null : args[index + 1];
  if (!evidenceDir || evidenceDir.startsWith("--") || args.some((arg, i) => arg !== "--withhold-unverified" && arg !== "--write" && arg !== "--evidence" && i !== index + 1)) {
    throw new Error("Usage: verify:famous-venues:web -- --evidence <dir> [--write] [--withhold-unverified]");
  }
  const write = args.includes("--write");
  const today = new Date().toISOString().slice(0, 10);
  const receiptPath = join(root, `verification_${today}.json`);
  if (write && existsSync(receiptPath)) throw new Error(`${receiptPath} already exists`);
  const packs = new Map();
  let entries = [];
  for (const file of files) {
    const pack = JSON.parse(readFileSync(join(root, file), "utf8"));
    const input = JSON.parse(readFileSync(join(evidenceDir, file), "utf8"));
    if (input.file !== file || !Array.isArray(input.rows) || !Number.isFinite(Date.parse(input.checkedAt)) || Date.parse(input.checkedAt) > Date.now()) {
      throw new Error(`Invalid evidence file: ${file}`);
    }
    const records = new Map(input.rows.map((record) => [record.id, record]));
    if (records.size !== input.rows.length || records.size !== pack.length || pack.some((row) => !records.has(row.id))) {
      throw new Error(`Evidence must cover each seed exactly once: ${file}`);
    }
    packs.set(file, pack);
    for (const row of pack) entries.push({ file, row, record: records.get(row.id), checkedAt: input.checkedAt });
  }
  const secondPassPath = join(evidenceDir, "second_pass.json");
  if (existsSync(secondPassPath)) entries = mergeWebEvidence(entries, JSON.parse(readFileSync(secondPassPath, "utf8")));
  const withheldPath = join(root, `withheld_${today}.json`);
  if (write && existsSync(withheldPath)) throw new Error(`${withheldPath} already exists`);
  const checks = [];
  for (const { row, record, checkedAt } of entries) {
    try {
      checks.push({ ...await verifyRowWithWebEvidence(row, record, headAnchorSource), checkedAt });
    } catch (error) {
      if (!args.includes("--withhold-unverified")) throw error;
      checks.push({ id: row.id, verdict: "unverified", outcome: "unverified", result: error.message, evidence: record.evidence ?? [], checkedAt });
    }
  }
  const applied = applyWebVerification(packs, entries, checks, today, args.includes("--withhold-unverified"));
  const summary = { ...summarizeVerification(applied.checks), withheld: applied.withheld.map((row) => row.id) };
  console.log(JSON.stringify(summary));
  if (write) {
    for (const [file, pack] of applied.packs) {
      writeFileSync(join(root, file), `${JSON.stringify(pack, null, 2)}\n`);
    }
    writeFileSync(receiptPath, `${JSON.stringify({ version: 1, verifiedAt: today, method: "web-evidence", summary, checks: applied.checks })}\n`);
    const removedPath = join(root, "removed.json");
    const removed = JSON.parse(readFileSync(removedPath, "utf8"));
    writeFileSync(removedPath, `${JSON.stringify([...new Set([...removed, ...applied.removed])], null, 2)}\n`);
    if (applied.withheld.length) writeFileSync(withheldPath, `${JSON.stringify({
      version: 1, reviewedAt: today,
      decision: "The captain authorised withholding unverified rows for this run.",
      meaning: "Withdrawal from current recommendations does not assert closure.",
      rows: applied.withheld,
    }, null, 2)}\n`);
  }
  if (summary.unverified.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
