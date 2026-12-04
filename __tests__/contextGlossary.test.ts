// CONTEXT.md is the ubiquitous language, and CLAUDE.md sends every agent session
// to read it. So it is held like any other contract: a term is defined ONCE, and
// a statement about the data path either matches the code or is a bug in the
// glossary rather than a wording preference.
//
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defined } from "@/__tests__/helpers/defined";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONTEXT = readFileSync(join(ROOT, "CONTEXT.md"), "utf8");

/** Every `**Term**:` heading, in file order. */
function glossaryTerms(): string[] {
  return [...CONTEXT.matchAll(/^\*\*([^*]+)\*\*:/gm)].map((m) => defined(m[1]));
}

describe("CONTEXT.md glossary", () => {
  it("defines every term exactly once", () => {
    const terms = glossaryTerms();
    const duplicates = terms.filter((term, i) => terms.indexOf(term) !== i);
    expect(duplicates).toEqual([]);
  });

  it("names a real module for each term added with one", () => {
    // A glossary entry that points at a module keeps its own claim checkable.
    const modules = [...CONTEXT.matchAll(/`(lib\/[A-Za-z0-9_.\-/]+\.tsx?)`/g)].map(
      (m) => m[1],
    );
    expect(modules.length).toBeGreaterThan(0);
    const missing = modules.filter((path) => !existsSync(join(ROOT, defined(path))));
    expect(missing).toEqual([]);
  });

  it("carries the vocabulary the price and belonging waves shipped", () => {
    const terms = new Set(glossaryTerms());
    for (const term of [
      "Price Band",
      "Price Standing",
      "Price Lane",
      "Pint Trust",
      "Pint Drop Confirmation",
      "Second Drinker",
      "Drink Measure",
      "Drink Lane",
      "Adult Self-Assertion",
      "Founding Member",
      "Referral Mark",
      "Starter Pack",
      "Wanted",
      "Open Crew",
    ]) {
      expect(terms, `${term} is missing from CONTEXT.md`).toContain(term);
    }
  });
});
