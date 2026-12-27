import { beforeEach, describe, expect, it, vi } from "vitest";

import { openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import {
  fetchKeenable,
  parseExtractedFact,
  searchKeenable,
} from "../scripts/lib/keenableAreaNews.mjs";

vi.mock("@/lib/harvest/sourcePolicy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/harvest/sourcePolicy")>();
  return { ...actual, openDataSourceUrl: vi.fn(actual.openDataSourceUrl) };
});

const FACT = {
  area: "soho",
  kind: "opening",
  title: "Golden Lion (Soho) opens in Soho",
  detail: "Golden Lion (Soho) pub opened in Soho on 27 August 2026.",
};

// A fact is only current inside a 21-day window ending at `now`, so every fixture
// dated 27 August 2026 must be judged against a pinned clock, never the wall clock.
const NOW = Date.parse("2026-08-28T12:00:00Z");

describe("Keenable area-news fence", () => {
  it("asks Keenable nothing while the source table refuses it", async () => {
    const fetchImpl = vi.fn();
    await expect(searchKeenable("pubs", { env: {}, fetchImpl })).rejects.toThrow("sourcePolicy refuses keenable-search");
    await expect(
      fetchKeenable("https://catererlicensee.com/article", { env: {}, fetchImpl }),
    ).rejects.toThrow("sourcePolicy refuses keenable-search");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("Keenable area-news client, when the source table allows it", () => {
  beforeEach(() => {
    vi.mocked(openDataSourceUrl).mockImplementation((_id, path) => new URL(path, "https://api.keenable.ai/"));
  });

  it("asks for no page outside the registered publishers", async () => {
    const fetchImpl = vi.fn();
    await expect(fetchKeenable("https://example.com/article", { env: {}, fetchImpl })).rejects.toThrow(
      "requires a page of a registered news publisher",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("Keenable area-news extraction", () => {
  it("requires the reviewed UK bar address and borough for an area update", () => {
    const check = (area: string, address: string) => parseExtractedFact({ content: JSON.stringify({
      area, kind: "buzz", title: "Be At One changes hands",
      detail: `The Be At One brand changed hands on 8 December 2026. The bar is at ${address}.`,
    }) }, { currentYear: 2026, now: Date.parse("2026-12-26T12:00:00Z") });
    expect(check("islington", "12 Upper Street")).toBeTruthy();
    expect(check("islington", "23 Wellington Street")).toBeNull();
    expect(check("soho", "12 Upper Street")).toBeNull();
  });

  it("rejects a known venue when its dataset borough does not match the fact area", () => {
    expect(parseExtractedFact({ content: JSON.stringify({
      ...FACT,
      area: "teddington",
      title: "The Old King's Head opens in Teddington",
      detail: "The Old King's Head pub opened in Teddington on 27 August 2026.",
    }) }, {
      currentYear: 2026,
      now: NOW,
    })).toBeNull();
  });
});
