// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ConditionsChip from "@/components/desktop/ConditionsChip";
import { useTonightLaneCue } from "@/components/map/usePersonaTonight";
import { loadWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import VenueTonightChips from "@/components/map/VenueTonightChips";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

describe("painted read reuse", () => {
  let root: ReturnType<typeof createRoot>;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-12T19:00:00Z"));
    clearSurfaceCache();
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.removeItem("pubmaxx:analytics-consent:v1");
    clearSurfaceCache();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function WeatherReader() {
    const cue = useTonightLaneCue(true);
    return createElement("output", null, cue.gardenCue);
  }

  it("shares conditions between the map chip and persona, including a return visit", async () => {
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      requests.push(String(input));
      return Response.json({ summary: {
        drinkLine: "Warm enough for the garden.", factsLine: "18°C, dry.",
        dateLabel: "Today", stale: false,
      } });
    });
    const readers = () => createElement("div", null,
      createElement(ConditionsChip), createElement(WeatherReader));

    await act(async () => root.render(readers()));
    expect(container.querySelector(".conditionsChip")?.textContent).toContain("18°C, dry.");
    expect(container.querySelector("output")?.textContent).toBe("Warm enough for the garden.");
    expect(requests).toEqual(["/api/tonight-conditions"]);

    await act(async () => root.render(null));
    await act(async () => root.render(readers()));
    expect(container.querySelector("output")?.textContent).toBe("Warm enough for the garden.");
    expect(container.querySelector(".conditionsChip")?.textContent).toContain("18°C, dry.");
    expect(requests).toEqual(["/api/tonight-conditions"]);
  });

  it("shares a live listings answer between the map loader and venue chips", async () => {
    const requests: string[] = [];
    const listing = {
      id: "quiz-1", venueId: "v1", placeName: "The Test Arms", kind: "quiz",
      startsAt: new Date().toISOString(), title: "Quiz night",
      source: { label: "Venue", url: "https://example.com/quiz" },
      observedAt: new Date().toISOString(), confidence: "listed",
    };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      requests.push(String(input));
      return Response.json({ rows: [listing], servedAt: new Date().toISOString() });
    });

    const result = await loadWhatsOnTonight();
    expect(result.status).toBe("ready");
    expect(result.rows).toEqual([listing]);
    await act(async () => root.render(createElement(VenueTonightChips, {
      id: "v1", name: "The Test Arms",
    })));
    expect(container.textContent).toContain("Quiz");
    expect(requests).toEqual(["/api/whats-on?window=tonight&limit=60"]);
  });
});
