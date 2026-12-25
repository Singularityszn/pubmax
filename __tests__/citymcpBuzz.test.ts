import { describe, expect, it } from "vitest";

import { trimCityBuzz } from "@/lib/citymcp/buzz";

describe("trimCityBuzz", () => {
  it("returns null for non-objects and missing buzz", () => {
    expect(trimCityBuzz(undefined)).toBeNull();
    expect(trimCityBuzz(null)).toBeNull();
    expect(trimCityBuzz("nope")).toBeNull();
    expect(trimCityBuzz({})).toBeNull();
    expect(trimCityBuzz({ name: "The George" })).toBeNull();
    expect(trimCityBuzz({ buzz: {} })).toBeNull();
    expect(trimCityBuzz({ buzz: { value: {} } })).toBeNull();
  });

  it("trims summary and https mentions, dropping everything else", () => {
    const out = trimCityBuzz({
      name: "The George",
      buzz: {
        value: {
          summary: "Praised for its galleried yard; queues on weekends.",
          mentions: [
            { label: "The Infatuation", url: "https://www.theinfatuation.com/x" },
            { label: "Dodgy", url: "http://insecure.example.com" },
            { label: "Relative", url: "/reviews/george" },
            { label: "", url: "https://empty-label.example.com" },
            { url: "https://www.tripadvisor.co.uk/y", name: "Tripadvisor" },
          ],
          extraneous: "dropped",
        },
        source: "CityMCP",
      },
    });
    expect(out).not.toBeNull();
    expect(out?.summary).toMatch(/galleried yard/);
    expect(out?.mentions).toEqual([
      { label: "The Infatuation", url: "https://www.theinfatuation.com/x" },
      { label: "empty-label.example.com", url: "https://empty-label.example.com" },
      { label: "Tripadvisor", url: "https://www.tripadvisor.co.uk/y" },
    ]);
    expect(out as object).not.toHaveProperty("extraneous");
  });
});
