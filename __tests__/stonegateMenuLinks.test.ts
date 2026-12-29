import { afterEach, describe, expect, it, vi } from "vitest";
import { isHarvestableChainMenuUrl, isHarvestableOperatorUrl, isHarvestableStonegateSitemap } from "@/lib/harvest/sourcePolicy";
import { coverageFetcher, linkedStonegatePdf } from "../scripts/harvest/uk-prices/londonCoverageFetch";

const branch = "https://www.slugandlettuce.co.uk/bars/bristol-harbourside";
const pdf = "https://24-social.com/stonegate/0VzKJgPbwtrMiQJ8zPdj/domains/62/menus/18667/drinks_menu-web.pdf";
const referral = { finalUrl: branch + "/menus", body: '<a href="' + pdf + '">Drinks</a>' };
const host = "slugandlettuce.co.uk";

it("limits Stonegate sitemap discovery to the exact files listed by each operator", () => {
  const heritage = "https://www.heritagepubs.co.uk";
  const social = "https://www.socialpubandkitchen.co.uk";
  const beAtOne = "https://www.beatone.co.uk";
  const tankAndPaddle = "https://www.tankandpaddle.co.uk";
  const venueFile = "/sitemaps/venue-sg-venue-1190.xml";
  const barFile = "/sitemaps/venue-bao-081c921b61ee9d5a90ae7501066.xml";
  for (const [origin, branchIndex] of [
    [heritage, venueFile], [social, venueFile], [beAtOne, barFile], [tankAndPaddle, "/sitemaps/venue-sg-venue-1029.xml"],
  ] as const) {
    const index = origin + "/sitemap.xml";
    const links = [origin + "/sitemaps/brand.xml", origin + branchIndex];
    for (const link of links) {
      expect(isHarvestableStonegateSitemap(link, index, links)).toBe(true);
      expect(isHarvestableStonegateSitemap(link, index, [])).toBe(false);
      expect(isHarvestableStonegateSitemap(link, origin + "/menus", links)).toBe(false);
      expect(isHarvestableChainMenuUrl(link, "stonegate-menu-prices")).toBe(false);
      expect(isHarvestableOperatorUrl(link)).toBe(false);
    }
  }
  const unrelated = "https://www.slugandlettuce.co.uk/sitemaps/brand.xml";
  expect(isHarvestableStonegateSitemap(unrelated, new URL("/sitemap.xml", branch).href, [unrelated])).toBe(false);

  const url = heritage + venueFile;
  for (const link of [
    social + venueFile, heritage + barFile, url + "?preview", url + "#menu",
    heritage + "/sitemaps/admin.xml", heritage + "/sitemaps/../sitemaps/brand.xml",
    heritage + "/sitemaps/venue-sg-venue-order.xml", url + "/booking",
  ]) expect(isHarvestableStonegateSitemap(link, heritage + "/sitemap.xml", [link]), link).toBe(false);
});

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

describe("King's Arms Soho single-pub menu", () => {
  const home = "https://www.kingsarms-soho.co.uk";
  const soho = {
    ...target, host: "kingsarms-soho.co.uk", url: home + "/", venueId: "venue-uk-w475721718",
    name: "King's Arms", address: "23, Poland Street, London, W1F 8QJ", postcode: "W1F 8QJ", chain: false,
  };
  const drinks = "https://24-social.com/stonegate/0VzKJgPbwtrMiQJ8zPdj/domains/47/menus/19102/lgbtq-_drinksmenu-3_e_kingsarms_web.pdf";
  const anchor = '<a href="' + drinks + '">Drinks menu</a>';
  const menu = { finalUrl: home + "/menus", body: "<address>23 Poland Street, W1F 8QJ</address>" + anchor };

  it("requires the recorded sole pub, its home URL, the public menu, the postcode and the exact linked document", () => {
    expect(linkedStonegatePdf(drinks, soho, menu)).toBe(true);
    expect(linkedStonegatePdf(drinks, { ...soho, url: home }, menu)).toBe(true);
    expect(isHarvestableOperatorUrl(drinks)).toBe(false);
    expect(isHarvestableChainMenuUrl(drinks, "stonegate-menu-prices")).toBe(false);
    for (const change of [
      { venueId: "venue-uk-w475721719" }, { kind: "club" }, { chain: true }, { postcode: "W1F 8QQ" },
      { name: "Other King's Arms" }, { address: "25, Poland Street, London, W1F 8QJ" },
      { postcode: null }, { host }, { url: home + "/menus" }, { url: home + "/order" }, { url: home + "/?q=1" },
      { url: "https://www.popworldparty.co.uk/" }, { url: "https://kingsarms-soho.co.uk/" },
    ]) expect(linkedStonegatePdf(drinks, { ...soho, ...change }, menu)).toBe(false);
    for (const finalUrl of [
      home, home + "/", home + "/menus?member=1", home + "/offers", home + "/drinks", home + "/booking",
      home + "/sitemap.xml", home + "/account", home + "/other/menus", branch + "/menus",
    ]) expect(linkedStonegatePdf(drinks, soho, { ...menu, finalUrl })).toBe(false);
    for (const body of [
      anchor, "W1F 8QJ", "W1F 8QQ" + anchor, "W1F 8QJX" + anchor, "<script>W1F 8QJ</script>" + anchor,
      "W1F 8QJ<!--" + anchor + "-->", "W1F 8QJ <script>" + anchor + "</script>",
      "W1F 8QJ. Not for commercial use." + anchor, "W1F 8QJ <form>" + anchor + "</form>",
      "W1F 8QJ <div hidden>" + anchor + "</div>", "W1F 8QJ <template>" + anchor + "</template>",
    ]) expect(linkedStonegatePdf(drinks, soho, { ...menu, body })).toBe(false);
    for (const url of [
      drinks.replace("/47/", "/48/"), drinks.replace("19102", "19103"), drinks.replace("web.pdf", "v2.pdf"),
      drinks.replace("24-social.com", "other.example"), drinks + "?download=1", pdf,
    ]) expect(linkedStonegatePdf(url, soho, { ...menu, body: menu.body.replace(drinks, url) })).toBe(false);
    expect(linkedStonegatePdf(drinks, target, { ...referral, body: menu.body })).toBe(false);
  });

  it("accepts a streamed menu card only when the page places it in the matching public slot", () => {
    const slot = '<template id="B:6"></template>';
    const card = '<div hidden id="S:6"><article>' + anchor + '</article></div>';
    const release = '<script>$RC("B:6","S:6")</script>';
    const accepts = (body: string) => linkedStonegatePdf(drinks, soho, { ...menu, body: "W1F 8QJ " + body });
    expect(accepts(slot + card + release)).toBe(true);
    expect(accepts(card + release)).toBe(false);
    expect(accepts(slot + card)).toBe(false);
    expect(accepts(slot + card + release.replace("B:6", "B:5"))).toBe(false);
    expect(accepts(slot + card + release.replace("S:6", "S:5"))).toBe(false);
    expect(accepts(slot + card + "<!--" + release + "-->")).toBe(false);
    expect(accepts(slot + card.replace("hidden", 'hidden aria-hidden="true"') + release)).toBe(false);
  });

  it("reads a direct PDF once and refuses a redirect even to the same URL", async () => {
    const calls: string[] = [];
    let redirect = true;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push(url);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
      if (redirect) return new Response(null, { status: 301, headers: { location: url } });
      return new Response(new Uint8Array([37, 80, 68, 70]), { headers: { "content-type": "application/pdf" } });
    });
    await expect(coverageFetcher("stonegate-menu-prices")(drinks, soho, menu)).rejects.toThrow();
    expect(calls).toEqual(["https://24-social.com/robots.txt", drinks]);
    redirect = false;
    calls.length = 0;
    const result = await coverageFetcher("stonegate-menu-prices")(drinks, soho, menu);
    expect(result.body).toBe("Draught menu");
    expect(calls).toEqual(["https://24-social.com/robots.txt", drinks]);
  });

  it("keeps the linked document behind the registered role, robots and redirect checks", async () => {
    const calls: string[] = [];
    let disallow = true;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push(url);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\n" + (disallow ? "Disallow: /" : "Allow: /"));
      return new Response(null, { status: 302, headers: { location: drinks.replace("19102", "19103") } });
    });
    await expect(coverageFetcher()(drinks, soho, menu)).rejects.toThrow();
    expect(calls).toEqual([]);
    await expect(coverageFetcher("stonegate-menu-prices")(drinks, soho, menu)).rejects.toThrow();
    expect(calls).toEqual(["https://24-social.com/robots.txt"]);
    disallow = false;
    calls.length = 0;
    await expect(coverageFetcher("stonegate-menu-prices")(drinks, soho, menu)).rejects.toThrow();
    expect(calls).toEqual(["https://24-social.com/robots.txt", drinks]);
  });
});
