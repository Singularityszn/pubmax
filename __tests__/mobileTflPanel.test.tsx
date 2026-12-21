// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import MobileTflPanel from "@/components/mobile/MobileTflPanel";
import { useMobileTflStatus } from "@/components/mobile/useMobileTflStatus";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOTHING = { asOf: "2026-12-21T10:00:00Z", weather: null, tubeLines: [], signals: [] };
const answer = vi.fn<() => Promise<Response>>();
let container: HTMLDivElement;
let root: Root;

const Panel = () => createElement(MobileTflPanel, { status: useMobileTflStatus("london") });

const open = () => act(async () => root.render(createElement(Panel)));
const shows = (text: string) => vi.waitFor(async () => {
  await act(async () => undefined);
  expect(container.textContent).toContain(text);
});

beforeEach(() => {
  clearSurfaceCache();
  answer.mockReset();
  vi.stubGlobal("fetch", () => answer());
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it.each([
  ["the route could not reach TfL", { ...NOTHING, asOf: null, error: "CityMCP request failed" }],
  ["the route only has an old answer with nothing in it", { ...NOTHING, stale: true }],
])("does not call the lines clear when %s, and checks again on Retry", async (_case, body) => {
  answer.mockImplementation(async () => Response.json(body));
  await open();
  await shows("We couldn't check TfL updates.");
  expect(container.textContent).not.toContain("Nothing disrupting");

  answer.mockImplementation(async () => Response.json({ ...NOTHING, tubeLines: [{ line: "Victoria", status: "Severe Delays" }] }));
  await act(async () => container.querySelector("button")!.click());
  await shows("Victoria");
  expect(container.textContent).not.toContain("couldn't check");
});

it("keeps its words when TfL answered and nothing is disrupted", async () => {
  answer.mockImplementation(async () => Response.json(NOTHING));
  await open();
  await shows("Nothing disrupting tonight.");
});
