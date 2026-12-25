// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VisitReportPanel from "@/components/visits/VisitReportPanel";
import { readNoiseNote, noiseNotePath } from "@/lib/noiseNote";
import type { VisitReportDTO } from "@/lib/visitReports";

// "Could you hear each other?" read back from the venue's own Visit Reports.
// The panel mounts through its real loader (fetchVisitReports) against a
// stubbed /api/visit-reports, so every assertion is what a reader sees.

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: null, session: null }),
}));

function report(
  id: string,
  visitedAt: string,
  fields: Partial<VisitReportDTO>,
): VisitReportDTO {
  return {
    id,
    venueId: "venue-1",
    handle: `drinker-${id}`,
    visitedAt,
    createdAt: `${visitedAt}T23:00:00.000Z`,
    busyness: null,
    noise: null,
    seating: null,
    serviceWait: null,
    note: "",
    ...fields,
  };
}

// Newest first, as the public read returns them. One row carries no noise
// answer and must be neither counted nor dated in the noise line.
const MIXED: VisitReportDTO[] = [
  report("a", "2026-10-10", { noise: "loud", note: "Band on from nine." }),
  report("b", "2026-10-09", { noise: "easy-to-talk", busyness: "quiet" }),
  report("c", "2026-10-07", { busyness: "steady", note: "Quiz night." }),
  report("d", "2026-10-01", { noise: "had-to-shout", seating: "standing" }),
];

let host: HTMLElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

function serve(response: () => Response): void {
  fetchMock = vi.fn(async () => response());
  vi.stubGlobal("fetch", fetchMock);
}

function ready(reports: VisitReportDTO[]): () => Response {
  return () =>
    new Response(JSON.stringify({ status: "ready", reports }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
}

async function mountPanel(mode: "full" | "peek" = "full"): Promise<void> {
  await act(async () => {
    root.render(
      createElement(VisitReportPanel, {
        venueId: "venue-1",
        venueName: "The Crown",
        mode,
        onOpenFull: mode === "peek" ? () => {} : undefined,
      }),
    );
  });
  // The read resolves through a microtask chain after mount; one macrotask
  // lets it land before anything is asserted.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Could you hear each other, from the visits shown", () => {
  it("only displays a shared note at its own pub for half an hour from the report", () => {
    const now = Date.parse("2026-12-28T18:00:00Z");
    const path = noiseNotePath("venue-one", "easy-to-talk", now);
    const { hash, pathname, search } = new URL(path, "https://pubmaxxing.com");
    expect(pathname + search).toBe("/pubs/venue-one");
    expect(readNoiseNote(hash, "venue-one", now + 1_799_999)).toMatchObject({ noise: "easy-to-talk", reported: now });
    expect(readNoiseNote(hash, "venue-one", now + 1_800_000)).toBeNull();
    expect(readNoiseNote(hash, "venue-two", now)).toBeNull();
    expect(readNoiseNote(hash, "venue-one", now - 1)).toBeNull();
    expect(readNoiseNote(hash.replace("easy-to-talk", "full-name"), "venue-one", now)).toBeNull();
    expect(readNoiseNote(hash + ".more", "venue-one", now)).toBeNull();
  });

  it("keeps every dated, attributed account and its own observations", async () => {
    serve(ready(MIXED));
    await mountPanel();

    const rows = Array.from(host.querySelectorAll("article"));
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.querySelector("time")?.getAttribute("datetime"))).toEqual([
      "2026-10-10",
      "2026-10-09",
      "2026-10-07",
      "2026-10-01",
    ]);
    const [first, second, third, fourth] = rows;
    if (!first || !second || !third || !fourth) {
      throw new Error("expected four rendered visit accounts");
    }
    expect(first.textContent).toContain("@drinker-a");
    expect(first.textContent).toContain("Visited 10 Oct 2026");
    expect(first.textContent).toContain("Band on from nine.");
    expect(first.textContent).toContain("Noise: loud");
    expect(second.textContent).toContain("@drinker-b");
    expect(second.textContent).toContain("Noise: easy to talk");
    expect(second.textContent).toContain("Crowd: quiet");
    expect(third.textContent).toContain("@drinker-c");
    expect(third.textContent).toContain("Quiz night.");
    expect(third.textContent).not.toContain("Noise:");
    expect(fourth.textContent).toContain("@drinker-d");
    expect(fourth.textContent).toContain("Noise: had to shout");
    expect(fourth.textContent).toContain("Seats: standing");
    // The full lane keeps a way to report each original account.
    for (const row of rows) {
      expect(row.querySelector("button")?.textContent).toBe("Report");
    }
  });
});
