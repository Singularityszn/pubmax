import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, prefetch: () => undefined }) }));

import TonightProvenanceLines from "@/app/tonight/TonightProvenanceLines";
import NightAreaCoverage from "@/components/night/NightAreaCoverage";
import { PalMeetingScreen } from "@/components/pal/PalExperience";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import { planningConfidenceLabel } from "@/lib/planIntelligence";
import { areaCoverageLabel } from "@/lib/areaButton";
import { getNightArea } from "@/lib/nightAreas";
import { nightAreaOptionLabel, nightAreaPickerSplits, nightAreaSelectorGroups } from "@/lib/nightAreaPicker";
import { provenanceLabel } from "@/lib/tonight";
import { checkedLabel } from "@/lib/whatsOnBadges";

describe("VOICE.md compliance audit", () => {
  it("labels rendered area coverage with available actions", () => {
    const document = new JSDOM(
      renderToStaticMarkup(createElement(NightAreaCoverage)),
    ).window.document;
    const rows = document.querySelectorAll('[aria-label="All area coverage"] > li');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const ready = row.getAttribute("data-route-ready") === "true";
      expect(row.querySelector(".nightAreaCoverage__badge")?.textContent).toBe(
        ready ? "Plan a crawl" : "Browse pubs",
      );
      expect(row.querySelector("a")?.textContent).toBe(ready ? "Open planner" : "See the pubs");
    }
  });
});

describe("reader-facing evidence and coverage", () => {
  it.each([undefined, null, "", "not-a-date"])("names missing source dates in reader words: %s", (date) => {
    expect(checkedLabel(date)).toBe("No date on this yet");
    expect(provenanceLabel(date)).toBe("No date on this yet");
    const html = renderToStaticMarkup(createElement(TonightProvenanceLines, {
      provenance: {
        whatsOn: "1 listing · via what’s-on", out: "1 listing via Ticketmaster",
        whatsOnDated: false, whatsOnUndated: true, outDated: false,
      },
      nearestSuffix: null,
    }));
    expect(html.match(/The (?:pub listings|live listings) source check date is not recorded\./gu)).toHaveLength(2);
    expect(html).not.toContain("Freshness unknown");
  });

  it.each([null, undefined, "", "not-a-date", "2026-10-02T12:00:00Z"])(
    "uses reader-facing freshness labels for %s",
    (date) => {
      for (const label of [provenanceLabel(date), checkedLabel(date)]) {
        expect(label).toBe(date === "2026-10-02T12:00:00Z" ? "Checked 2 Oct" : "No date on this yet");
        expect(label).not.toContain("Freshness unknown");
      }
    },
  );

  it.each([
    [false, false], [false, true], [true, false], [true, true],
  ])("dates each Tonight lane independently (%s, %s)", (whatsOnDated, outDated) => {
    const html = renderToStaticMarkup(createElement(TonightProvenanceLines, {
      provenance: { whatsOn: "Pub listings", out: "Music listings", whatsOnDated, whatsOnUndated: !whatsOnDated, outDated },
      nearestSuffix: " · nearest Soho first",
    }));
    const lines = html.split("</p>");
    expect(lines[0]).toContain("Pub listings · nearest Soho first");
    expect(lines[1]).toContain("Music listings");
    for (const [index, dated] of [whatsOnDated, outDated].entries()) {
      if (dated) expect(lines[index]).not.toContain("source check date is not recorded.");
      else expect(lines[index]).toContain("source check date is not recorded.");
    }
    expect(html).not.toContain("Freshness unknown");
  });

  it("prints no date notice for absent Tonight lanes", () => {
    const html = renderToStaticMarkup(createElement(TonightProvenanceLines, {
      provenance: { whatsOn: null, out: null, whatsOnDated: false, whatsOnUndated: false, outDated: false },
      nearestSuffix: null,
    }));
    expect(html).toBe("");
  });

  it("names area coverage in pub words, not evidence stages or score bands", () => {
    const now = new Date("2026-07-13T12:00:00.000Z");
    for (const [coverageStatus, label] of [
      ["captured", "Not all checked"], ["reviewed", "Not all checked"],
      ["discovered", "Rough guess"], ["paused", "Gone stale"],
    ] as const) {
      expect(areaCoverageLabel({ ...getNightArea("clapham"), coverageStatus }, now)?.label).toBe(label);
    }
    expect(planningConfidenceLabel("high")).toBe("Prices checked");

    const groups = nightAreaSelectorGroups(new Date("2026-07-13T12:00:00.000Z"));
    expect(groups.map((group) => group.label)).toEqual([
      "Crawl-ready",
      "Not crawl-ready yet",
    ]);
    const notReady = groups[1]?.areas.find((area) => area.slug === "barnes");
    expect(notReady).toBeDefined();
    expect(nightAreaOptionLabel(notReady!, false, nightAreaPickerSplits(groups))).toBe("Barnes");
  });

  it("keeps the Pub Pal meeting free of product-speak", () => {
    const html = renderToStaticMarkup(createElement(PalMeetingScreen, {
      appearance: DEFAULT_PAL_DRAFT.appearance,
      onMeet: () => undefined,
    }));
    expect(html).not.toContain("Optional by design");
    expect(html).not.toContain("Route before character");
    expect(html).toContain("Your Pub Pal");
    expect(html).toMatch(/<h1[^>]*>Plan your night with Pub Pal<\/h1>/u);
  });
});
