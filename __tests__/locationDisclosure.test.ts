// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TodayGetThereStrip from "@/app/today/TodayGetThereStrip";
import { ANALYTICS_EVENTS, sanitizeEvent } from "@/lib/analyticsEvents";
import { buildClientErrorReport, redactClientErrorText } from "@/lib/clientErrorReport";
import {
  LOCATION_MANUAL_OPEN_LABEL,
  LOCATION_SHARE_LABEL,
  locationAreaOriginLine,
  locationDisclosureLines,
  locationOverclaimFindings,
} from "@/lib/locationDisclosure";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

// Astra F01 (6 Sep 2026): /today asked for a location under "It stays on this
// page and is never saved.", then sent a rounded point to our server, which
// passed it to Transport for London. /privacy described that in full. The
// prompt and the policy were describing two different products, and the prompt
// was the one the reader was answering.

const SURFACES = ["today-last-train", "tonight-walk-and-last-train"] as const;

describe("the disclosure says what actually happens", () => {

  it("refuses the claim the audit found, and passes the sentences we now print", () => {
    expect(
      locationOverclaimFindings("It stays on this page and is never saved.").map(
        (finding) => finding.id,
      ),
    ).toEqual(["never-leaves", "never-saved"]);
    expect(
      locationOverclaimFindings(
        "your rough position is used once to check your nearest station and is never saved",
      ).map((finding) => finding.id),
    ).toEqual(["never-saved"]);
    for (const surface of SURFACES) {
      expect(
        locationOverclaimFindings(locationDisclosureLines(surface).join(" ")),
      ).toEqual([]);
    }
  });
});

describe("no coordinate leaves through another door", () => {
  it("no analytics event may carry a coordinate prop", () => {
    for (const [name, props] of Object.entries(ANALYTICS_EVENTS)) {
      for (const prop of props as readonly string[]) {
        expect(
          /^(lat|lng|lon|longitude|latitude|coords?|coordinates|point)$/i.test(prop),
          `${name}.${prop}`,
        ).toBe(false);
      }
    }
  });

  it("the sanitiser drops a coordinate somebody attaches anyway", () => {
    const event = sanitizeEvent("tonight_screen_view", {
      lat: 51.5074,
      lng: -0.1278,
    });
    expect(event).not.toBeNull();
    expect(JSON.stringify(event)).not.toContain("51.5074");
  });

  it("an error report loses the query a coordinate rides in", () => {
    const message =
      "Failed to fetch https://pubmaxxing.com/api/last-train?lat=51.507&lng=-0.128";
    const redacted = redactClientErrorText(message, 300);
    expect(redacted).not.toContain("51.507");
    expect(redacted).not.toContain("lat=");
    const report = buildClientErrorReport({
      kind: "unhandled-rejection",
      name: "TypeError",
      message,
      path: "/today",
    });
    expect(JSON.stringify(report)).not.toContain("51.507");
  });
});

// The card is mounted, so these hold whichever helper asks the browser and
// whichever child makes the request.
describe("the get-there card, as a reader uses it", () => {
  const FIX = { latitude: 51.5138427, longitude: -0.1312968 };
  const LAST_TRAIN = {
    station: { id: "940GZZLUTCR", name: "Tottenham Court Road", distanceM: 210 },
    trains: [],
    generatedAt: "2026-12-21T21:00:00.000Z",
  };
  const getCurrentPosition = vi.fn<Geolocation["getCurrentPosition"]>();
  const watchPosition = vi.fn<Geolocation["watchPosition"]>();
  const request = vi.fn(async (input: RequestInfo | URL) =>
    Response.json(String(input).startsWith("/api/last-train") ? LAST_TRAIN : { disruption: null }));
  let host: HTMLDivElement;
  let root: Root;

  const text = () => host.textContent ?? "";
  const tap = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((entry) => entry.textContent === label);
    if (!button) throw new Error(`No button says "${label}": ${text()}`);
    await act(async () => button.click());
  };
  const sent = () => request.mock.calls.map(([input]) => String(input));

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", request);
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition, watchPosition, clearWatch: vi.fn() },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(TodayGetThereStrip)));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    clearSurfaceCache();
    sessionStorage.clear();
    Reflect.deleteProperty(navigator, "geolocation");
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("asks once, after the tap, and sends only the rounded point", async () => {
    // Every line of the disclosure is on screen while nothing has been asked.
    for (const line of locationDisclosureLines("today-last-train")) expect(text()).toContain(line);
    expect(locationOverclaimFindings(text())).toEqual([]);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();

    await tap(LOCATION_SHARE_LABEL["today-last-train"]);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();

    await act(async () => getCurrentPosition.mock.calls[0]![0]({ coords: FIX } as GeolocationPosition));
    await vi.waitFor(() => expect(sent()).toEqual([
      "/api/last-train?lat=51.514&lng=-0.131",
      "/api/tfl-disruption?lat=51.514&lng=-0.131",
    ]));
    expect(JSON.stringify(request.mock.calls)).not.toMatch(/51\.5138|0\.1312/);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it("discards a train delivered after 04:00 without resending the reader's point", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-13T03:59:59Z"));
      await tap(LOCATION_SHARE_LABEL["today-last-train"]);
      request.mockImplementationOnce(async () => {
        const response = Response.json({
          ...LAST_TRAIN,
          generatedAt: new Date().toISOString(),
          trains: [{ lineId: "victoria", lineName: "Victoria", clock: "00:32", pastMidnight: true }],
        });
        vi.setSystemTime(new Date("2026-12-13T04:00:03Z"));
        return response;
      });
      await act(async () => getCurrentPosition.mock.calls[0]![0]({ coords: FIX } as GeolocationPosition));
      await vi.waitFor(() => expect(text()).toContain("Check TfL before you go."));
      expect(text()).not.toContain("00:32");
      expect(sent().filter((url) => url.startsWith("/api/last-train"))).toHaveLength(1);
      expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the areas on a refusal, and answers for the area", async () => {
    await tap(LOCATION_SHARE_LABEL["today-last-train"]);
    await act(async () => getCurrentPosition.mock.calls[0]![1]!({ code: 1 } as GeolocationPositionError));
    await tap("Soho");
    await vi.waitFor(() => expect(text()).toContain(locationAreaOriginLine("Soho")));
    expect(sent()[0]).toBe("/api/last-train?lat=51.514&lng=-0.136");
  });

  it("lets the reader clear the area if the train summary cannot load", async () => {
    vi.doMock("@/lib/tonightGetHome", () => { throw new Error("Chunk unavailable"); });
    request.mockImplementationOnce(async () => Response.json({ ...LAST_TRAIN, generatedAt: new Date().toISOString() }));
    try {
      await tap(LOCATION_MANUAL_OPEN_LABEL);
      await tap("Soho");
      await act(async () => vi.dynamicImportSettled());
      expect(text()).toContain("Couldn’t load last trains.");
      await tap("Change area");
      expect(text()).toContain(LOCATION_MANUAL_OPEN_LABEL);
      expect(text()).not.toContain("Couldn’t load last trains.");
    } finally {
      vi.doUnmock("@/lib/tonightGetHome");
    }
  });

  it("answers for an area without asking the browser at all", async () => {
    await tap(LOCATION_MANUAL_OPEN_LABEL);
    await tap("Soho");
    await vi.waitFor(() => expect(text()).toContain(locationAreaOriginLine("Soho")));
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(watchPosition).not.toHaveBeenCalled();
  });
});
