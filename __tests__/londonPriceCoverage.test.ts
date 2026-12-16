import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cheapestComparablePint,
  deduplicatePriceObservations,
  londonPriceChannel,
  readLondonPricePage,
  type LondonPriceObservation,
} from "@/lib/harvest/londonPriceCoverage";
import { coverageFetcher, termsRestrictCollection } from "@/scripts/harvest/uk-prices/londonCoverageFetch";
import type { Target } from "@/scripts/harvest/uk-prices/londonCoverageRoster";

vi.mock("node:timers/promises", () => ({ setTimeout: async () => undefined }));

afterEach(() => vi.unstubAllGlobals());

const menu = {
  venueId: "venue-test",
  sourceUrl: "https://example.com/menu",
  checkedAt: "2026-12-01T12:00:00Z",
  channel: "in-pub",
} as const;

describe("London price coverage", () => {
  it.each(["Membership prices", "5pm", "17:00", "Tue-Fri", "Summer selection", "Delivery"])(
    "retains the complete leading HTML %s context", (restriction) => {
      for (const item of ["Guinness pint £4.80", "Guinness HALF £3.00 | PINT £4.80",
        "Guinness PINT £4.80 | HALF £3.00", "Guinness rarebit £7.00"]) {
        const rows = readLondonPricePage(
          `<h2>In-pub menu</h2><p>${restriction}<br>${item}</p>` +
          "<p>Guinness pint £7.60</p>", "html", { ...menu, channel: "unknown" },
        );
        const restricted = rows.filter((row) => row.pricePence !== 760);
        expect(restricted.length).toBeGreaterThan(0);
        for (const row of restricted) {
          expect(row.standardMenu).toBe(false);
          if (restriction === "Delivery") expect(row.channel).toBe("delivery");
          if (restriction !== "Delivery" && restriction !== "Summer selection") {
            expect(row.offer?.terms).toContain(restriction);
          }
        }
        expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
      }
    },
  );

  it.each(["Drinks", "Draught", "Guinness"])("accepts a plain leading HTML %s context", (heading) => {
    const rows = readLondonPricePage(
      `<h2>In-pub menu</h2><p>${heading}<br>Guinness pint £7.60</p>`, "html", { ...menu, channel: "unknown" },
    );
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it("retains a standalone PDF Delivery channel across all following prices", () => {
    const source = "In-pub menu\nGuinness pint £7.60\nDelivery\nGuinness pint £4.80\nCamden Hells pint £5.00";
    const channel = londonPriceChannel(source, "text", menu.sourceUrl);
    expect(channel).toBe("unknown");
    const rows = readLondonPricePage(source, "text", { ...menu, channel });
    expect(rows.map(({ item, pricePence, channel }) => [item, pricePence, channel])).toEqual([
      ["Guinness", 760, "in-pub"], ["Guinness", 480, "delivery"], ["Camden Hells", 500, "delivery"],
    ]);
    expect(cheapestComparablePint(rows)).toEqual(expect.objectContaining({ item: "Guinness", pricePence: 760 }));
  });

  it.each(["html", "text"] as const)("retains %s channel state across plain sibling headings", (format) => {
    const source = format === "html"
      ? "<h2>Delivery</h2><h2>Drinks</h2><p>Guinness pint £4.80</p><h2>In-pub</h2><h2>Beer</h2><p>Guinness pint £7.60</p>"
      : "Delivery\n## Drinks\nGuinness pint £4.80\nIn-pub\n## Beer\nGuinness pint £7.60";
    const rows = readLondonPricePage(source, format, { ...menu, channel: "unknown" });
    expect(rows.map(({ channel }) => channel)).toEqual(["delivery", "in-pub"]);
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it.each(["Delivery", "Online ordering", "In-pub"])("retains PDF %s sections for every extraction branch", (heading) => {
    const rows = readLondonPricePage(
      `${heading}\nGuinness pint £6.00\nGuinness rarebit £7.00\nBecks HALF £3.00 | PINT £5.00\n` +
      "Becks PINT £5.00 | HALF £3.00\nDelivery\nGuinness pint £6.00\nIn-pub\nGuinness pint £6.00",
      "text", { ...menu, channel: "unknown" },
    );
    const channel = heading === "Delivery" ? "delivery" : heading === "In-pub" ? "in-pub" : "public-ordering";
    expect(rows.slice(0, 4).map((row) => row.channel)).toEqual([channel, channel, channel, channel]);
    expect(rows).toContainEqual(expect.objectContaining({ channel: "delivery", item: "Guinness", pricePence: 600 }));
    expect(rows).toContainEqual(expect.objectContaining({ channel: "in-pub", item: "Guinness", pricePence: 600 }));
  });

  it.each(["heading", "caption", "header", "text"])("retains the R14 time window in a %s", (placement) => {
    const terms = "Tue–Fri 5pm–9pm";
    const source = placement === "heading"
      ? `<h2>In-pub menu</h2><h3>${terms}</h3><p>Guinness pint £4.80</p>`
      : placement === "text" ? `In-pub menu\n${terms}\nGuinness pint £4.80`
      : `<h2>In-pub menu</h2><table>${placement === "caption" ? `<caption>${terms}</caption>`
        : `<tr><th colspan="3">${terms}</th></tr>`}<tr><th>Drink</th><th>HALF</th><th>PINT</th></tr>` +
        "<tr><td>Guinness</td><td>£3.00</td><td>£4.80</td></tr></table>";
    const rows = readLondonPricePage(source, placement === "text" ? "text" : "html", { ...menu, channel: "unknown" });
    expect(rows.length).toBe(placement === "heading" || placement === "text" ? 1 : 2);
    for (const row of rows) expect(row.offer?.terms).toContain(terms);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it.each(["5pm", "17:00", "Tue-Fri", "Membership prices", "Summer selection"])(
    "excludes unconfirmed %s context from every menu representation", (heading) => {
      const prices = "<tr><th>Drink</th><th>HALF</th><th>PINT</th></tr>" +
        "<tr><td>Guinness</td><td>£3.00</td><td>£4.80</td></tr>";
      const sources = [
        [`In-pub menu\n${heading}\nGuinness pint £4.80`, "text"],
        [`<h2>In-pub menu</h2><h3>${heading}</h3><p>Guinness pint £4.80</p>`, "html"],
        [`<h2>In-pub menu</h2><table><caption>${heading}</caption>${prices}</table>`, "html"],
        [`<h2>In-pub menu</h2><table><tr><th>${heading}</th></tr>${prices}</table>`, "html"],
        [`<h2>In-pub menu</h2><p>Guinness HALF £3.00 | PINT £4.80<br>${heading}</p>`, "html"],
        [`<h2>In-pub menu</h2><p>Guinness PINT £4.80 | HALF £3.00<br>${heading}</p>`, "html"],
      ] as const;
      for (const [source, format] of sources) {
        const rows = readLondonPricePage(source, format, { ...menu, channel: "unknown" });
        expect(rows.length).toBeGreaterThan(0);
        expect(cheapestComparablePint(rows)).toBeNull();
      }
    },
  );

  it.each(["Drinks", "Draught", "Beer", "Cider", "On tap", "Menu", "In-pub menu", "Guinness"])(
    "accepts positively in-pub prices under the plain %s heading", (heading) => {
      for (const format of ["text", "html"] as const) {
        const source = format === "text" ? `In-pub menu\n${heading}\nGuinness pint £7.60`
          : `<h2>In-pub menu</h2><h3>${heading}</h3><p>Guinness pint £7.60</p>`;
        const rows = readLondonPricePage(source, format, { ...menu, channel: "unknown" });
        expect(cheapestComparablePint(rows)).toEqual(expect.objectContaining({ pricePence: 760, offer: null }));
      }
    },
  );

  it.each(["caption", "header"])("accepts a plain %s without inheriting the next table's unknown context", (placement) => {
    const heading = (text: string) => placement === "caption" ? `<caption>${text}</caption>`
      : `<tr><th colspan="3">${text}</th></tr>`;
    const prices = "<tr><th>Drink</th><th>PINT</th><th>HALF</th></tr>" +
      "<tr><td>Guinness</td><td>£7.60</td><td>£4.10</td></tr>";
    const rows = readLondonPricePage(
      `<h2>In-pub menu</h2><table>${heading("Draught")}${prices}</table>` +
      `<table>${heading("Summer selection")}${prices}</table>`, "html", { ...menu, channel: "unknown" },
    );
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.standardMenu)).toEqual([true, true, false, false]);
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
    expect(cheapestComparablePint(rows.slice(2))).toBeNull();
  });

  it("keeps unconfirmed contexts outside standard deduplication and comparison", () => {
    const [standard] = readLondonPricePage("<h2>In-pub menu</h2><p>Guinness pint £6.00</p>", "html", menu);
    const [unconfirmed] = readLondonPricePage(
      "<h2>In-pub menu</h2><h3>Summer selection</h3><p>Guinness pint £6.00</p>", "html", menu,
    );
    const [unknownChannel] = readLondonPricePage("<h2>Drinks</h2><p>Guinness pint £6.00</p>", "html", { ...menu, channel: "unknown" });
    if (!standard || !unconfirmed || !unknownChannel || unconfirmed.provenance !== "first-party") {
      throw new Error("Missing first-party menu observations");
    }
    expect(cheapestComparablePint([unconfirmed, unknownChannel])).toBeNull();
    expect(deduplicatePriceObservations([
      standard, unconfirmed, { ...unconfirmed, sourceUrl: "https://example.org/menu" }, unknownChannel,
    ])).toHaveLength(4);
    expect(cheapestComparablePint([unconfirmed, standard])).toBe(standard);
    expect(cheapestComparablePint([{ ...unconfirmed, offer: null }])).toBeNull();
  });

  it.each(["caption", "header"])("scopes a table's %s promotion to its own prices", (placement) => {
    const terms = "Happy hour members only Tue–Fri 17:00–21:30";
    const promotion = placement === "caption" ? `<caption>${terms}</caption>`
      : `<tr><th colspan="3">${terms}</th></tr>`;
    const rows = readLondonPricePage(
      `<h2>Drinks</h2><table>${promotion}<tr><th>Drink</th><th>HALF</th><th>PINT</th></tr>` +
      "<tr><td>Guinness</td><td>£3.00</td><td>£4.80</td></tr></table>" +
      "<table><tr><th>Drink</th><th>HALF</th><th>PINT</th></tr>" +
      "<tr><td>Guinness</td><td>£4.10</td><td>£7.60</td></tr></table>", "html", menu,
    );
    expect(rows).toHaveLength(4);
    expect(rows.filter((row) => row.offer)).toEqual([
      expect.objectContaining({ pricePence: 300, offer: { terms: expect.stringContaining(terms), times: "Tue–Fri 17:00–21:30" } }),
      expect.objectContaining({ pricePence: 480, offer: { terms: expect.stringContaining(terms), times: "Tue–Fri 17:00–21:30" } }),
    ]);
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it.each(["html", "text"] as const)("retains complete promotion headings for drinks and food in %s", (format) => {
    const terms = "Happy hour members only Tue–Fri 17:00–21:30";
    const source = format === "html"
      ? `<h2>${terms}</h2><h3>Drinks</h3><p>Guinness HALF £3.00 | PINT £4.80</p>` +
        "<h3>Food</h3><p>Guinness rarebit £7.00</p><h2>Standard drinks</h2><p>Guinness pint £7.60</p>"
      : `## ${terms}\n### Drinks\nGuinness HALF £3.00 | PINT £4.80\n### Food\nGuinness rarebit £7.00\n` +
        "## Standard drinks\nGuinness pint £7.60";
    const rows = readLondonPricePage(source, format, menu);
    expect(rows).toHaveLength(4);
    expect(rows.filter((row) => row.offer)).toHaveLength(3);
    for (const row of rows.filter((row) => row.offer)) {
      expect(row.offer).toEqual({ terms: expect.stringContaining(terms), times: "Tue–Fri 17:00–21:30" });
    }
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it("retains a food table's caption without applying it to the next table", () => {
    const rows = readLondonPricePage(
      "<h2>Food</h2><table><caption>Happy hour members only 17:00–21:30</caption>" +
      "<tr><td>Guinness rarebit</td><td>£7.00</td></tr></table>" +
      "<table><tr><td>Guinness rarebit</td><td>£7.00</td></tr></table>", "html", menu,
    );
    expect(rows).toEqual([
      expect.objectContaining({ kind: "food", pricePence: 700, offer: {
        terms: expect.stringContaining("Happy hour members only 17:00–21:30"), times: "17:00–21:30",
      } }),
      expect.objectContaining({ kind: "food", pricePence: 700, offer: null }),
    ]);
  });

  it.each(["html", "text"] as const)("keeps matching prices in mixed %s channels distinct", (format) => {
    const source = format === "html"
      ? "<h2>In-pub menu</h2><h3>Drinks</h3><p>Guinness pint £6.00</p><h3>Food</h3><p>Guinness rarebit £7.00</p>" +
        "<h2>Delivery menu</h2><h3>Drinks</h3><p>Guinness pint £6.00</p><h3>Food</h3><p>Guinness rarebit £7.00</p>"
      : "In-pub menu\nGuinness pint £6.00\nGuinness rarebit £7.00\nDelivery menu\nGuinness pint £6.00\nGuinness rarebit £7.00";
    const channel = londonPriceChannel(source, format, menu.sourceUrl);
    expect(channel).toBe("unknown");
    const rows = readLondonPricePage(source, format, { ...menu, channel });
    expect(rows.map(({ kind, channel }) => [kind, channel])).toEqual([
      ["drink", "in-pub"], ["food", "in-pub"], ["drink", "delivery"], ["food", "delivery"],
    ]);
    expect(cheapestComparablePint(rows)).toEqual(expect.objectContaining({ channel: "in-pub", pricePence: 600 }));
  });

  it("ends channel scope at sibling containers", () => {
    const rows = readLondonPricePage(
      "<section><h2>Delivery menu</h2><p>Guinness pint £6.00</p></section>" +
      "<section><p>Guinness pint £6.00</p></section>", "html", { ...menu, channel: "unknown" },
    );
    expect(rows.map((row) => row.channel)).toEqual(["delivery", "unknown"]);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("keeps matching serving tables in distinct captioned channels", () => {
    const prices = "<tr><th>Drink</th><th>HALF</th><th>PINT</th></tr>" +
      "<tr><td>Guinness</td><td>£3.00</td><td>£6.00</td></tr>";
    const rows = readLondonPricePage(
      `<table><caption>In-pub menu</caption>${prices}</table><table><caption>Delivery menu</caption>${prices}</table>`,
      "html", { ...menu, channel: "unknown" },
    );
    expect(rows.map(({ channel, serving, pricePence }) => [channel, serving, pricePence])).toEqual([
      ["in-pub", "half pint", 300], ["in-pub", "pint", 600],
      ["delivery", "half pint", 300], ["delivery", "pint", 600],
    ]);
    expect(cheapestComparablePint(rows)).toEqual(expect.objectContaining({ channel: "in-pub", pricePence: 600 }));
  });

  it("retains parent restrictions and item restrictions with a promotion", () => {
    const rows = readLondonPricePage(
      "<h2>Members only Tue–Fri 17:00–21:30</h2><h3>Happy hour</h3>" +
      "<p>Guinness pint £4.80 with a meal</p><h2>Standard drinks</h2><p>Guinness pint £7.60</p>", "html", menu,
    );
    const deal = rows.find((row) => row.pricePence === 480);
    expect(deal?.offer?.terms).toContain("Members only Tue–Fri 17:00–21:30");
    expect(deal?.offer?.terms).toContain("with a meal");
    expect(deal?.offer?.times).toBe("Tue–Fri 17:00–21:30");
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it.each([
    ["Guinness pint £4.80", [480]],
    ["Guinness rarebit £7.00", [700]],
    ["Beef burger £8.00", [800]],
    ["Guinness HALF £3.00 | PINT £4.80", [300, 480]],
    ["Guinness PINT £4.80 | HALF £3.00", [480, 300]],
  ] as const)("retains wrapped restrictions for %s", (item, prices) => {
    const restriction = "Tue–Fri 17:00–21:30, members only";
    const rows = readLondonPricePage(
      `<h2>Happy hour</h2><p>${item}<br>${restriction}</p>` +
      "<h2>Standard drinks</h2><p>Guinness pint £7.60</p>", "html", menu,
    );
    expect(rows.filter((row) => row.offer).map((row) => row.pricePence)).toEqual(prices);
    for (const row of rows.filter((row) => row.offer)) {
      expect(row.offer?.terms).toContain(`${item}\n${restriction}`);
      expect(row.offer?.times).toBe("Tue–Fri 17:00–21:30");
    }
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it("retains a promotion's owned leading description", () => {
    const rows = readLondonPricePage(
      "<h2>Happy hour</h2><p>Members only<br>Guinness pint £4.80</p>", "html", menu,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.offer?.terms).toContain("Members only\nGuinness pint £4.80");
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it.each(["17:00–21:30", "Membership prices"])("excludes %s table prices without a happy hour label", (restriction) => {
    const rows = readLondonPricePage(
      `<table><caption>${restriction}</caption><tr><th>Drink</th><th>HALF</th><th>PINT</th></tr>` +
      "<tr><td>Guinness</td><td>£3.00</td><td>£4.80</td></tr></table>" +
      "<p>Guinness pint £7.60</p>", "html", menu,
    );
    expect(rows.filter((row) => row.offer).map((row) => row.pricePence)).toEqual([300, 480]);
    for (const row of rows.filter((row) => row.offer)) expect(row.offer?.terms).toContain(restriction);
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it("excludes an unmarked PDF membership price from standard pints", () => {
    const source = "In-pub menu\nMembership prices\nGuinness pint £4.80";
    const rows = readLondonPricePage(source, "text", { ...menu, channel: "unknown" });
    expect(rows).toEqual([expect.objectContaining({
      channel: "in-pub", pricePence: 480, serving: "pint",
      offer: { terms: source, times: null },
    })]);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it.each([
    ["Guinness pint £4.80", [480]],
    ["Guinness HALF £3.00 | PINT £4.80", [300, 480]],
    ["Guinness PINT £4.80 | HALF £3.00", [480, 300]],
    ["Guinness rarebit £7.00", [700]],
  ] as const)("retains consecutive PDF restrictions for %s", (item, prices) => {
    const terms = "Membership prices\nTue–Fri 17:00–21:30";
    const rows = readLondonPricePage(
      `In-pub menu\n${terms}\n${item}\nGuinness pint £7.60`, "text", { ...menu, channel: "unknown" },
    );
    expect(rows.filter((row) => row.offer).map((row) => row.pricePence)).toEqual(prices);
    for (const row of rows.filter((row) => row.offer)) {
      expect(row.offer?.terms).toContain(terms);
      expect(row.offer?.times).toBe("Tue–Fri 17:00–21:30");
    }
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it.each(["Happy hour", "17:00–21:30", "Membership prices"])("ends plain PDF %s context at a blank line", (restriction) => {
    const rows = readLondonPricePage(
      `In-pub menu\n${restriction}\n\nGuinness pint £7.60`, "text", { ...menu, channel: "unknown" },
    );
    expect(rows).toEqual([expect.objectContaining({ offer: null, channel: "in-pub", pricePence: 760 })]);
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it.each([
    ["Happy hour", "in-pub"], ["17:00–21:30", "in-pub"],
    ["Delivery", "delivery"], ["Online ordering", "public-ordering"],
  ] as const)("excludes an unmarked PDF %s price", (restriction, channel) => {
    const rows = readLondonPricePage(`In-pub menu\n${restriction}\nGuinness pint £4.80`, "text", menu);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.channel).toBe(channel);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it.each(["text", "html"] as const)("refuses explicit collection prohibitions in %s terms", (format) => {
    for (const text of ["You agree not to scrape this website.", "You must never use automated tools.",
      "Automated access is not authorised.", "You may not use robots to collect data.",
      "Scrape or bulk-download menu data without written permission.",
      "Use automated tools without our prior written consent.",
      "Collect prices by scraping without express written permission.",
      "Print pages for your personal, non-commercial use, but all other copying is prohibited.",
      "All copying of site content is prohibited.",
    ]) {
      expect(termsRestrictCollection(format === "html" ? `<p>${text}</p>` : text, format)).toBe(true);
    }
    expect(termsRestrictCollection("You may scrape this website with our permission.", format)).toBe(false);
    expect(termsRestrictCollection("Automated access is permitted. Photos require written permission.", format)).toBe(false);
    expect(termsRestrictCollection("Print at home for personal, non-commercial use. Menu data may be reused.", format)).toBe(false);
    expect(termsRestrictCollection("Public menus may be reused. All other copying is prohibited.", format)).toBe(false);
    expect(termsRestrictCollection("All copying is prohibited for photos. Public menu prices may be reused.", format)).toBe(false);
    expect(termsRestrictCollection("Do not photograph staff without written consent.", format)).toBe(false);
  });

  it("keeps Alma rarebit as food even when the dish name includes Guinness", () => {
    const rows = readLondonPricePage("<h2>Food</h2><p>Guinness rarebit £7.00</p>", "html", menu);
    expect(rows).toEqual([expect.objectContaining({ item: "Guinness rarebit", kind: "food", pricePence: 700 })]);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("keeps Harrow's untraceable estimate apart from an independently sourced pint", () => {
    const legacy: LondonPriceObservation = {
      ...menu, kind: "drink", category: "beer", item: "Lager", pricePence: 460,
      serving: null, provenance: "untraceable-legacy", sourceUrl: null, currency: "GBP",
      offer: null, observedAt: null, channel: "unknown",
      standardMenu: false,
    };
    const [pint] = readLondonPricePage("<p>Carling pint £5.40</p>", "html", menu);
    expect(pint).toBeDefined();
    if (!pint) throw new Error("Missing Carling price");
    expect(cheapestComparablePint([legacy])).toBeNull();
    expect(deduplicatePriceObservations([legacy, pint])).toHaveLength(2);
    expect(cheapestComparablePint([legacy, pint])).toBe(pint);
  });

  it.each([["HALF", "PINT", "3.00", "5.00"], ["PINT", "HALF", "5.00", "3.00"]])(
    "matches the New Inn's %s and %s amounts to the printed columns",
    (first, second, cheaper, dearer) => {
      const rows = readLondonPricePage(
        `<h2>Draught</h2><table><tr><th>Drink</th><th>${first}</th><th>${second}</th></tr>
        <tr><td>Becks</td><td>£${cheaper}</td><td>£${dearer}</td></tr></table>`, "html", menu,
      );
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ item: "Becks", serving: "half pint", pricePence: 300 }),
        expect.objectContaining({ item: "Becks", serving: "pint", pricePence: 500 }),
      ]));
      expect(cheapestComparablePint(rows)?.pricePence).toBe(500);
    },
  );

  it("keeps Golden Lion's £2.30 public ordering listing at unknown size", () => {
    const rows = readLondonPricePage(
      "<p>Not accepting online orders</p><h2>Beer</h2><p>Carlsberg £2.30</p>",
      "html", { ...menu, channel: "public-ordering" },
    );
    expect(rows).toEqual([expect.objectContaining({ pricePence: 230, serving: null, channel: "public-ordering" })]);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("matches the New Inn's inline HALF and PINT labels without inheriting the first measure", () => {
    const rows = readLondonPricePage("<h2>Draughts</h2><li>Becks HALF £3.00 | PINT £5.00</li>", "html", menu);
    expect(rows.map(({ item, serving, pricePence }) => [item, serving, pricePence])).toEqual([
      ["Becks", "half pint", 300], ["Becks", "pint", 500],
    ]);
  });

  it.each([false, true])("retains happy hour context for serving pairs (table: %s)", (table) => {
    const source = "<h2>Happy hour</h2>" + (table
      ? "<table><tr><th>Drink</th><th>HALF</th><th>PINT</th></tr>" +
        "<tr><td>Guinness</td><td>£3.00</td><td>£4.80</td></tr></table>"
      : "<p>Guinness HALF £3.00 | PINT £4.80</p>") +
      "<h2>Standard drinks</h2><p>Guinness pint £7.60</p>";
    const rows = readLondonPricePage(source, "html", { ...menu, sourceUrl: "https://example.com/drinks-menu" });
    expect(rows.filter((row) => row.offer)).toEqual([
      expect.objectContaining({ pricePence: 300, serving: "half pint", offer: { terms: expect.stringContaining("Happy hour"), times: null } }),
      expect.objectContaining({ pricePence: 480, serving: "pint", offer: { terms: expect.stringContaining("Happy hour"), times: null } }),
    ]);
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it.each(["html", "text"] as const)("keeps food promotions separate in %s menus", (format) => {
    const source = format === "html"
      ? "<h2>Happy hour</h2><h3>Food</h3><p>Beef burger £8.00</p><p>Guinness rarebit £7.00</p>"
      : "## Happy hour\n### Food\nBeef burger £8.00\nGuinness rarebit £7.00";
    const rows = readLondonPricePage(source, format, menu);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ item: "Beef burger", kind: "food", pricePence: 800, offer: { terms: expect.stringContaining("Happy hour"), times: null } }),
      expect.objectContaining({ item: "Guinness rarebit", kind: "food", pricePence: 700, offer: { terms: expect.stringContaining("Happy hour"), times: null } }),
    ]));
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("keeps identical food prices in standard and promotion sections distinct", () => {
    const rows = readLondonPricePage(
      "<h2>Food</h2><p>Beef burger £8.00</p><h2>Happy hour</h2><h3>Food</h3><p>Beef burger £8.00</p>",
      "html", menu,
    );
    expect(rows).toEqual([
      expect.objectContaining({ item: "Beef burger", kind: "food", pricePence: 800, offer: null }),
      expect.objectContaining({ item: "Beef burger", kind: "food", pricePence: 800, offer: { terms: expect.stringContaining("Happy hour"), times: null } }),
    ]);
  });

  it.each([
    [false, "PINT", "HALF", "4.00", "2.50"], [true, "PINT", "HALF", "4.00", "2.50"],
    [false, "HALF", "PINT", "2.50", "4.00"], [true, "HALF", "PINT", "2.50", "4.00"],
  ] as const)("classifies serving pairs by the drink (table: %s, %s then %s)", (table, first, second, firstPrice, secondPrice) => {
    const source = table
      ? `<table><tr><th>Drink</th><th>${first}</th><th>${second}</th></tr>` +
        `<tr><td>Coca-Cola</td><td>£${firstPrice}</td><td>£${secondPrice}</td></tr>` +
        "<tr><td>Mystery drink</td><td>£5.00</td><td>£3.00</td></tr></table>"
      : `<p>Coca-Cola ${first} £${firstPrice} | ${second} £${secondPrice}</p><p>Mystery drink PINT £5.00 | HALF £3.00</p>`;
    const rows = readLondonPricePage(source, "html", menu);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ item: "Coca-Cola", category: "soft-drink", serving: "pint", pricePence: 400 }),
      expect.objectContaining({ item: "Coca-Cola", category: "soft-drink", serving: "half pint", pricePence: 250 }),
    ]));
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it.each([
    ["https://example.com/menus?channel=delivery", "html", "<h2>Drinks</h2><p>Guinness pint £6.00</p>", "delivery"],
    ["https://example.com/delivery/menu", "html", "<p>Guinness pint £6.00</p>", "delivery"],
    ["https://example.com/menus/drinks.pdf", "text", "Delivery menu\nGuinness pint £6.00", "delivery"],
    ["https://example.com/menu", "html", "<h2>Delivery menu</h2><p>Guinness pint £6.00</p>", "delivery"],
    ["https://example.com/online-ordering-1", "html", "<p>Guinness pint £6.00</p>", "public-ordering"],
    ["https://example.com/menu?channel=takeaway", "html", "<p>Guinness pint £6.00</p>", "public-ordering"],
    ["https://example.com/menu", "html", "<p>Guinness pint £6.00</p>", "unknown"],
    ["https://example.com/menu", "html", "<h2>In-pub menu</h2><p>Guinness pint £6.00</p>", "in-pub"],
  ] as const)("retains channel evidence from %s (%s)", (sourceUrl, format, source, expectedChannel) => {
    const channel = londonPriceChannel(source, format, sourceUrl);
    expect(channel).toBe(expectedChannel);
    const rows = readLondonPricePage(source, format, { ...menu, sourceUrl, channel });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.channel).toBe(expectedChannel);
    expect(cheapestComparablePint(rows)?.pricePence ?? null).toBe(expectedChannel === "in-pub" ? 600 : null);
    const [walkIn] = readLondonPricePage("<p>Guinness pint £6.00</p>", "html", menu);
    if (!walkIn) throw new Error("Missing in-pub price");
    expect(deduplicatePriceObservations([...rows, walkIn])).toHaveLength(expectedChannel === "in-pub" ? 1 : 2);
  });

  it("keeps Roxy's £4.80 timed pint deal out of the regular prices", () => {
    const rows = readLondonPricePage(
      "<h2>Draught</h2><p>Guinness pint £7.60</p><h2>Happy hour</h2>" +
      "<p>Camden draught pint £4.80 Tue–Fri 17:00–21:30; Sat 15:00–22:30</p>", "html", menu,
    );
    expect(rows).toContainEqual(expect.objectContaining({
      pricePence: 480, serving: "pint", offer: { terms: expect.stringContaining("Happy hour"), times: "Tue–Fri 17:00–21:30; Sat 15:00–22:30" },
    }));
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it("links the Roxy FAQ price to the explicit happy hour schedule", () => {
    const rows = readLondonPricePage(
      "<h4>When is Happy Hour?</h4><p>Happy Hour runs: Tue–Fri 5:00pm–9:30pm and Sat 3:00pm–10:30pm.</p>" +
      "<h4>What deals are included in Happy Hour?</h4><p>Deals include 2 cocktails for £12, Camden draught pints for £4.80.</p>",
      "html", menu,
    );
    expect(rows).toContainEqual(expect.objectContaining({
      item: "Camden draught", pricePence: 480, serving: "pint",
      offer: { terms: expect.stringContaining("Happy Hour"), times: "Tue–Fri 5:00pm–9:30pm; Sat 3:00pm–10:30pm" },
    }));
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("excludes a beer festival price from regular pint comparisons", () => {
    const rows = readLondonPricePage(
      "<p>Guest beers are £5 a pint during the beer festival.</p>", "html",
      { ...menu, sourceUrl: "https://example.com/beer-festival" },
    );
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("keeps a Scotch egg from being classified as a whisky", () => {
    const rows = readLondonPricePage("<p>Classic Scotch egg £9.00</p>", "html", menu);
    expect(rows).toEqual([expect.objectContaining({ item: "Classic Scotch egg", kind: "food" })]);
  });

  it.each(["html", "text"] as const)("does not inherit food classification for shot and bomb offers in %s", (format) => {
    const source = format === "html"
      ? "<h2>Small plates</h2><p>Crispy squid £8.00</p>" +
        "<h2>Get the shots in</h2><h3>Grab three for £10</h3><p>Get a round of shots or mini tipples.</p>" +
        "<h2>Brilliant bombs</h2><h3>Get two bombs for £10</h3><p>Jager Bomb, Skittle Bomb, Soco Bomb.</p>"
      : "Small plates\nCrispy squid £8.00\nGet the shots in\nGrab three for £10\n" +
        "Get a round of shots or mini tipples.\nBrilliant bombs\nGet two bombs for £10\nJager Bomb, Skittle Bomb, Soco Bomb.";
    const rows = readLondonPricePage(source, format, { ...menu, sourceUrl: "https://example.com/deals" });
    expect(rows.filter((row) => row.kind === "food")).toEqual([
      expect.objectContaining({ item: "Crispy squid", pricePence: 800 }),
    ]);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("deduplicates equivalent copies and retains channel and price conflicts", () => {
    const [walkIn] = readLondonPricePage("<p>Guinness pint £6.00</p>", "html", menu);
    if (walkIn?.provenance !== "first-party") throw new Error("Missing first-party Guinness price");
    const [delivery] = readLondonPricePage(
      "<h2>Delivery menu</h2><p>Guinness pint £5.50</p>", "html", menu,
    );
    if (delivery?.provenance !== "first-party") throw new Error("Missing first-party delivery price");
    const deliveryCopy = { ...delivery, sourceUrl: "https://example.org/copied-menu", provenance: "third-party-reported" as const };
    const conflict = { ...walkIn, sourceUrl: "https://example.org/menu", pricePence: 620 };
    const copy = { ...walkIn, sourceUrl: "https://example.org/copied-menu", provenance: "third-party-reported" as const };
    expect(deduplicatePriceObservations([copy, deliveryCopy, conflict, walkIn, delivery])).toEqual([walkIn, delivery, conflict]);
    expect(cheapestComparablePint([delivery, walkIn, conflict])).toBe(walkIn);
  });
});

describe("London coverage redirect permissions", () => {
  it.each([
    ["https://example.com", "https://www.example.com"],
    ["http://example.com", "https://example.com"],
  ])("checks the stricter origin when %s redirects to %s", async (origin, canonical) => {
    for (const rules of ["Allow: /\nCrawl-delay: 120", "Disallow: /", "Allow: /\nCrawl-delay: 3"]) {
      const requests: string[] = [];
      vi.stubGlobal("fetch", async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : String(input);
        requests.push(url);
        if (url === `${origin}/robots.txt`) return new Response("User-agent: *\nAllow: /\nCrawl-delay: 2");
        if (url === `${origin}/menu`) return new Response(null, { status: 301, headers: { location: `${canonical}/menu` } });
        if (url === `${canonical}/robots.txt`) return new Response(`User-agent: *\n${rules}`);
        if (url === `${canonical}/menu`) return new Response("<p>Guinness pint £6.00</p>", { headers: { "content-type": "text/html" } });
        throw new Error(`Unexpected request: ${url}`);
      });
      const target: Target = {
        venueId: menu.venueId, name: "Test pub", kind: "pub", address: "1 Test Street", postcode: null,
        borough: "Camden", url: `${origin}/menu`, host: "example.com", chain: false,
      };
      const result = coverageFetcher()(target.url, target);
      if (rules.endsWith("3")) {
        await expect(result).resolves.toMatchObject({ finalUrl: `${canonical}/menu`, format: "html" });
        expect(requests).toContain(`${canonical}/menu`);
      } else {
        await expect(result).rejects.toThrow(rules.includes("120") ? /request interval/ : /robots.txt refused/);
        expect(requests).not.toContain(`${canonical}/menu`);
      }
      expect(requests).toContain(`${canonical}/robots.txt`);
    }
  });
});
