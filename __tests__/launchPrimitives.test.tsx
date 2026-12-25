import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TrustPill from "@/components/ui/trust-pill";
import {
  priceStandingFor,
  priceStandingLabel,
} from "@/lib/priceTier";

describe("TrustPill", () => {
  const day = Date.UTC(2026, 8, 3, 12);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 10, 22, 12));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const at = (ms: number) => new Date(ms).toISOString();
  const render = (decision: Parameters<typeof TrustPill>[0]["decision"]) =>
    renderToStaticMarkup(createElement(TrustPill, { decision }));

  const confirmed = priceStandingFor({ confirmed: { priceGbp: 5.4, observedAt: at(day) } });
  const listed = priceStandingFor(
    { listed: { priceGbp: 5.9, sourceUrl: "https://pub.example/menu", observedAt: at(day) } },
  );
  const estimate = priceStandingFor(
    { estimate: { priceGbp: 6.6, basis: "regional_baseline", sampleSize: 120, computedAt: at(day) } },
  );
  const nothing = priceStandingFor({});

  it("prints the confirmed price without attribution", () => {
    const html = render(confirmed);
    expect(html).toContain("£5.40");
    expect(html).not.toContain("Confirmed 3 Sept");
    expect(html).toContain('data-standing="confirmed"');
    expect(html).toContain('aria-hidden="true"');
  });

  it("says there is no price yet on the grey standing, and shows no figure", () => {
    const html = render(nothing);
    expect(html).toContain(priceStandingLabel("none"));
    expect(html).not.toContain("Confirmed");
    expect(html).not.toContain("£");
  });

  it("dates only a confirmed price, because the other three have no confirmation day", () => {
    for (const decision of [listed, estimate, nothing]) {
      expect(render(decision)).not.toContain("3 Sept");
    }
  });
});
