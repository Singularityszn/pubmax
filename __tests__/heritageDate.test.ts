import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  classifyHeritageDate,
  heritageDateIsAgeEvidence,
} from "../lib/heritageDate.mjs";

// F07. The Captain Kidd card showed 1701, the year the pirate it is named after
// was hanged at Execution Dock, and the index sorted the pub among the oldest
// in London on it. A year in a cited sentence is not the pub's own date, so a
// date carries a value, a precision and the TYPE of event it dates, and only an
// age-evidence type may order a pub by age.

const ROOT = path.join(__dirname, "..");

type Row = {
  name: string;
  slug: string;
  era: string | null;
  dateValue?: string | null;
  datePrecision?: string | null;
  dateType?: string | null;
  dateLabel?: string | null;
  facts: { fact: string }[];
};

function historicRows(): Row[] {
  return JSON.parse(
    readFileSync(path.join(ROOT, "public/data/historic_pubs.json"), "utf8"),
  ) as Row[];
}

describe("an associated event never becomes a founding date", () => {
  it("types the year the pub was named for, and refuses it as an age", () => {
    const date = classifyHeritageDate(
      "The Captain Kidd at 108 Wapping High Street is a Grade II listed riverside pub in a converted former warehouse, named after the pirate William Kidd, who was hanged at the nearby Execution Dock in 1701.",
    );
    expect(date?.value).toBe("1701");
    expect(date?.precision).toBe("year");
    expect(date?.type).toBe("associated_event");
    expect(date?.ageSortYear).toBeNull();
    expect(date?.label).toBe("Linked to 1701");
  });
});

describe("unknown stays unknown", () => {
  it("does not promote a year with no cue near it", () => {
    const date = classifyHeritageDate(
      "notable pub and meeting place in London in the 18th and 19th centuries",
    );
    expect(date?.type).toBe("unknown");
    expect(date?.ageSortYear).toBeNull();
    expect(date?.label).toBe("19th century");
  });
});

describe("the shipped index", () => {
  it("never carries an era whose type is not age evidence", () => {
    const offences = historicRows()
      .filter((r) => r.era !== null && !heritageDateIsAgeEvidence(r.dateType))
      .map((r) => `${r.name}: era ${r.era} typed ${r.dateType}`);
    expect(offences).toEqual([]);
  });
});
