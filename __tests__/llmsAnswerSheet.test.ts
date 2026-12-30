import { expect, it } from "vitest";
import { GET } from "@/app/llms-full.txt/route";

it("gives answer engines London statistics and a few examples with links to the public guides", async () => {
  const response = await GET();
  expect(response.headers.get("content-type")).toContain("text/plain");
  const sheet = await response.text();
  expect(sheet).toContain("The London Pint Index averages");
  const cheapest = sheet.split("\n").find(line => line.includes("Where is the cheapest listed pint in London?"));
  expect(cheapest).toContain("https://pubmaxxing.com/pubs/");
  expect(cheapest).toContain("https://pubmaxxing.com/borough");
  const listings = sheet.split("\n").filter(line => /£[0-9.,]+ at | at .*£/.test(line));
  expect(listings.length).toBeGreaterThan(0);
  expect(listings.length).toBeLessThanOrEqual(3);
  expect((sheet.match(/https:\/\/pubmaxxing\.com\/pubs\//g) ?? []).length).toBeLessThanOrEqual(3);
  for (const path of ["/borough", "/stations", "/places", "/pint-index", "/map", "/llms.txt", "/terms#use"]) {
    expect(sheet.includes("https://pubmaxxing.com" + path)).toBe(true);
  }
  for (const link of sheet.match(/https?:\/\/[^\s)]+/g) ?? []) {
    expect(new URL(link.replace(/\.$/, "")).origin).toBe("https://pubmaxxing.com");
  }
});
