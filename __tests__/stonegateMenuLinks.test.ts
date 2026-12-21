import { afterEach, describe, expect, it, vi } from "vitest";
import { isHarvestableChainMenuUrl, isHarvestableOperatorUrl } from "@/lib/harvest/sourcePolicy";
import { coverageFetcher, linkedStonegatePdf } from "../scripts/harvest/uk-prices/londonCoverageFetch";

const branch = "https://www.slugandlettuce.co.uk/bars/bristol-harbourside";
const pdf = "https://24-social.com/stonegate/0VzKJgPbwtrMiQJ8zPdj/domains/62/menus/18667/drinks_menu-web.pdf";
const referral = { finalUrl: branch + "/menus", body: '<a href="' + pdf + '">Drinks</a>' };
const host = "slugandlettuce.co.uk";

describe("links from a verified Stonegate branch", () => {
  it("accepts the published branch routes and prices, including Craft Union's canonical pub path", () => {
    for (const path of [
      "https://www.craftunionpubs.com/pubs/crown-pub-sutton",
      branch + "/offers/2-for-1-cocktails",
      branch + "/offers/lunch-and-a-drink",
      "https://www.popworldparty.co.uk/clubs/newcastle",
      ...["bottled-lager-offer", "double-up", "newcastle-brown-ale-offer", "shots-and-bombs"].map(
        path => "https://www.craftunionpubs.com/pubs/star-wallington/offers/" + path,
      ),
      "https://www.craftunionpubs.com/pubs/crown-pub-sutton/offers/bottled-cider-offer",
    ]) expect(isHarvestableChainMenuUrl(path, "stonegate-menu-prices")).toBe(true);
    expect(isHarvestableChainMenuUrl(branch + "/offers/order/basket", "stonegate-menu-prices")).toBe(false);
    expect(isHarvestableChainMenuUrl("https://www.craftunionpubs.com/pubs/account", "stonegate-menu-prices")).toBe(false);
  });

  it("keeps ordering, booking and account pages outside menu permission", () => {
    for (const path of [
      "/order-now", "/orders", "/sign-up", "/terms-conditions", "/home", "/order-online", "/order-food",
      "/book-a-table", "/reserve-a-table", "/my-account", "/signup", "/gift-cards", "/contact-us",
      "/bars/order-online", "/pubs/book-a-table",
    ]) {
      expect(isHarvestableChainMenuUrl(new URL(path, branch).href, "stonegate-menu-prices"), path).toBe(false);
    }
  });

  it("accepts a linked menu on the publisher's asset host only with an official branch page", () => {
    expect(isHarvestableChainMenuUrl(pdf, "stonegate-menu-prices")).toBe(false);
    expect(isHarvestableOperatorUrl(pdf)).toBe(false);
    expect(isHarvestableOperatorUrl(pdf.replace("24-social.com", "www.24-social.com"))).toBe(false);
    expect(linkedStonegatePdf(pdf, target, referral)).toBe(true);
    for (const path of ["/", "/sitemap.xml"]) {
      const finalUrl = new URL(path, branch).href;
      expect(linkedStonegatePdf(pdf, target, { ...referral, finalUrl }), path).toBe(false);
    }
    expect(linkedStonegatePdf(pdf, target, { ...referral, body: "No menu here" })).toBe(false);
    expect(linkedStonegatePdf(pdf, target, { ...referral, finalUrl: "https://example.com/bar" })).toBe(false);
    expect(linkedStonegatePdf(pdf, { ...target, host: "craftunionpubs.com" }, referral)).toBe(false);
    expect(linkedStonegatePdf(pdf.replace("18667", "18666"), target, referral)).toBe(false);
  });

  it.each([
    pdf.replace("stonegate", "another-tenant"),
    pdf.replace("24-social.com", "cdn.example.org"),
    pdf.replace("/menus/", "/images/"),
    pdf.replace(".pdf", ".html"),
    pdf + "?checkout=1",
  ])("keeps other assets out of the menu reader", url => {
    expect(linkedStonegatePdf(url, target, { ...referral, body: '<a href="' + url + '">Link</a>' })).toBe(false);
  });
});

vi.mock("node:timers/promises", () => ({ setTimeout: async () => undefined }));
vi.mock("@/lib/harvest/pdfText", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/harvest/pdfText")>(),
  readPdfText: async (bytes: Uint8Array) => {
    // PDF.js takes ownership of its input. The original receipt must survive.
    structuredClone(bytes, { transfer: [bytes.buffer as ArrayBuffer] });
    return "Draught menu";
  },
}));
afterEach(() => { vi.unstubAllGlobals(); });

const target = {
  venueId: "venue-test", name: "Test", address: "1 Test Road", kind: "pub",
  host, url: branch, chain: true, postcode: null, borough: "",
};

it("preserves the original bytes from a linked menu and checks the document host's robots", async () => {
  const calls: string[] = [];
  const size = 4 * 1024 * 1024 + 1;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
    const payload = new Uint8Array(size);
    payload[0] = 37;
    return new Response(payload, { headers: { "content-type": "application/pdf" } });
  });
  const read = coverageFetcher("stonegate-menu-prices");
  const result = await read(pdf, target, referral);
  expect(calls).toEqual(["https://24-social.com/robots.txt", pdf]);
  expect(result.body).toBe("Draught menu");
  expect("bytes" in result && result.bytes?.byteLength).toBe(size);
  expect("bytes" in result && result.bytes?.[0]).toBe(37);
});

it("does not request an unlinked menu or a linked one a host declines", async () => {
  const fetch = vi.fn(async () => new Response("User-agent: *\nDisallow: /"));
  vi.stubGlobal("fetch", fetch);
  const read = coverageFetcher("stonegate-menu-prices");
  await expect(read(pdf, target, { ...referral, body: "" })).rejects.toThrow(/did not link/);
  const otherBranch = { ...referral, finalUrl: "https://www.slugandlettuce.co.uk/bars/glasgow/menus" };
  await expect(read(pdf, target, otherBranch)).rejects.toThrow(/did not link/);
  expect(fetch).not.toHaveBeenCalled();
  await expect(read(pdf, target, referral)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("https://24-social.com/robots.txt", expect.anything());
});

it("refuses a redirect even to another PDF on the same branch page", async () => {
  const other = pdf.replace("18667", "18666");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
    return new Response(null, { status: 302, headers: { Location: other } });
  });
  const read = coverageFetcher("stonegate-menu-prices");
  await expect(read(pdf, target, { ...referral, body: referral.body + '<a href="' + other + '">Other</a>' })).rejects.toThrow();
  expect(calls).toEqual(["https://24-social.com/robots.txt", pdf]);
});
