import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  describeInternalLanguage,
  internalLanguageFinding,
  internalLanguageFindings,
} from "../lib/heritageLanguageGate.mjs";

// F05. The Queens Arms card told every reader it was "a useful Victorian
// reference stop for the seeded heritage route", a note we wrote to ourselves
// published as a fact about a pub. This pins the gate that refuses that class
// of sentence, and then pins the shipped artifacts against the whole class, so
// the next one is a failing test rather than a live card.

const ROOT = path.join(__dirname, "..");

function readJson<T>(relative: string): T {
  return JSON.parse(readFileSync(path.join(ROOT, relative), "utf8")) as T;
}

describe("internal language is refused", () => {
  it("refuses the exact sentence the audit found in production", () => {
    const finding = internalLanguageFinding(
      "Pimlico pub from 1846; a useful Victorian reference stop for the seeded heritage route.",
    );
    expect(finding).not.toBeNull();
    expect(finding?.ruleId).toBe("seed-language");
    expect(describeInternalLanguage(finding)).toContain("seeded");
  });
});

describe("no shipped public description carries internal language", () => {
  it("the historic index publishes none", () => {
    const rows = readJson<
      { name: string; hook: string; facts: { fact: string }[] }[]
    >("public/data/historic_pubs.json");
    expect(rows.length).toBeGreaterThan(100);
    const offences: string[] = [];
    for (const row of rows) {
      for (const text of [row.hook, ...row.facts.map((f) => f.fact)]) {
        for (const finding of internalLanguageFindings(text)) {
          offences.push(`${row.name}: ${describeInternalLanguage(finding)}`);
        }
      }
    }
    expect(offences).toEqual([]);
  });
});
